import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { computeIncomeTax, computePF, computeESI, TaxInput } from './tax.calculator';
import { decryptPiiFields, decryptNestedPii } from '../../../utils/crypto.util';
import { MailService } from '../../../common/mail/mail.service';
import { getGroupParentCompanyIds, holidayCompanyFilter, isGroupWideUser } from '../../../utils/group-access.util';
import { computeLatePenalty, MAX_LATES_FALLBACK } from '../attendance/late-allowance.util';
import { resolveSaturdayWeeklyOff } from '../attendance/weekly-off.util';

/** Indian financial year (Apr–Mar) label, e.g. `FY 2025-26`. */
function financialYearLabel(month: number, year: number): string {
  const startYear = month >= 4 ? year : year - 1;
  const endYear = String((startYear + 1) % 100).padStart(2, '0');
  return `FY ${startYear}-${endYear}`;
}

interface TaxDeclarationRow {
  section: string;
  description?: string | null;
  approvedAmount?: unknown;
  declaredAmount?: unknown;
}

/**
 * Maps approved `TaxDeclaration` rows onto the calculator's old-regime inputs.
 * Amounts are annual; the calculator expects monthly rent.
 */
function summarizeTaxDeclarations(rows: TaxDeclarationRow[]) {
  const totals = { section80C: 0, section80D: 0, homeLoanInterest: 0, rentPaid: 0 };
  let cityType: 'metro' | 'non-metro' = 'non-metro';

  for (const row of rows) {
    const section = (row.section || '').trim().toUpperCase();
    const amount = Number(row.approvedAmount) || Number(row.declaredAmount) || 0;
    if (section === '80C') totals.section80C += amount;
    else if (section === '80D') totals.section80D += amount;
    else if (section === '24(B)' || section === '24B' || section === '24') totals.homeLoanInterest += amount;
    else if (section === 'HRA') {
      totals.rentPaid += amount / 12;
      const description = (row.description || '').toLowerCase();
      if (description.includes('metro') && !description.includes('non-metro')) cityType = 'metro';
    }
  }

  return { ...totals, cityType };
}

@Injectable()
export class PayrollService {
  constructor(private prisma: PrismaService, private mail: MailService) {}

  async setSalaryStructure(companyId: string, employeeId: string, data: any, userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const employee = await this.prisma.employee.findFirst({
      where: groupWide ? { id: employeeId } : { id: employeeId, companyId },
    });
    if (!employee) throw new NotFoundException('Employee not found in this company');
    const targetCompanyId = employee.companyId || companyId;
    const { effectiveFrom, ...rest } = data || {};

    // Normalize to the calendar date (UTC midnight) so edits always land on the same
    // day's row regardless of any time-of-day leftover on stored rows, and so the
    // latest-revision ordering in getSalaryStructure stays deterministic.
    const effectiveDate = (() => {
      const d = effectiveFrom && effectiveFrom.trim() ? new Date(effectiveFrom) : new Date();
      d.setUTCHours(0, 0, 0, 0);
      return d;
    })();
    const effectiveEnd = new Date(effectiveDate.getTime() + 24 * 60 * 60 * 1000);

    // Find existing structure row for this effective DATE (range, not exact instant)
    // to update in place instead of silently inserting a losing duplicate row.
    const existing = await this.prisma.salaryStructure.findFirst({
      where: { employeeId, effectiveFrom: { gte: effectiveDate, lt: effectiveEnd } },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    });

    const previous = await this.prisma.salaryStructure.findFirst({
      where: { employeeId },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    });
    const previousCtc = previous
      ? Number(previous.basic) + Number(previous.hra) + Number(previous.da) +
        Number(previous.conveyance) + Number(previous.medical) + Number(previous.specialAllowance)
      : 0;
    const revisedCtc = Number(rest.basic || 0) + Number(rest.hra || 0) + Number(rest.da || 0) +
      Number(rest.conveyance || 0) + Number(rest.medical || 0) + Number(rest.specialAllowance || 0);

    const [structure] = await this.prisma.$transaction([
      existing
        ? this.prisma.salaryStructure.update({ where: { id: existing.id }, data: { effectiveFrom: effectiveDate, ...rest } })
        : this.prisma.salaryStructure.create({ data: { employeeId, effectiveFrom: effectiveDate, ...rest } }),
      this.prisma.salaryRevision.create({
        data: {
          companyId: targetCompanyId,
          employeeId,
          effectiveFrom: effectiveDate,
          revisedCtc,
          previousCtc,
          reason: data.reason || 'salary_structure_update',
          remarks: data.remarks,
        },
      }),
    ]);
    return structure;
  }

  async getSalaryStructure(companyId: string, employeeId: string, userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const employee = await this.prisma.employee.findFirst({
      where: groupWide ? { id: employeeId } : { id: employeeId, companyId },
    });
    if (!employee) throw new NotFoundException('Employee not found in this company');
    const s = await this.prisma.salaryStructure.findFirst({
      where: { employeeId },
      orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
    });
    if (!s) return null;
    return {
      ...s,
      basic: Number(s.basic || 0),
      hra: Number(s.hra || 0),
      da: Number(s.da || 0),
      conveyance: Number(s.conveyance || 0),
      medical: Number(s.medical || 0),
      specialAllowance: Number(s.specialAllowance || 0),
      pfDeduction: Number(s.pfDeduction || 0),
      esiDeduction: Number(s.esiDeduction || 0),
      ptDeduction: Number(s.ptDeduction || 0),
    };
  }

  async openCycle(companyId: string, month: number, year: number) {
    return this.prisma.payrollCycle.upsert({
      where: { companyId_month_year: { companyId, month, year } },
      update: {},
      create: { companyId, month, year },
    });
  }

  async lockCycle(companyId: string, cycleId: string, userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const cycle = await this.prisma.payrollCycle.findFirst({
      where: groupWide ? { id: cycleId } : { id: cycleId, companyId },
    });
    if (!cycle) throw new NotFoundException('Payroll cycle not found');
    if (cycle.status === 'locked') throw new BadRequestException('Cycle already locked');
    return this.prisma.payrollCycle.update({ where: { id: cycleId }, data: { status: 'locked' } });
  }

  async listCycles(companyId: string, userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const cycles = await this.prisma.payrollCycle.findMany({
      where: groupWide ? {} : { companyId },
      include: { _count: { select: { payslips: true } } },
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
    });
    if (!cycles.length || !(this.prisma as any).payslip?.groupBy) return cycles;

    const cycleIds = cycles.map((c) => c.id);
    const aggs = await this.prisma.payslip.groupBy({
      by: ['payrollCycleId'],
      where: { payrollCycleId: { in: cycleIds } },
      _sum: { netPay: true, grossPay: true },
      _count: { _all: true },
    });
    const byCycle = new Map(aggs.map((a) => [a.payrollCycleId, a]));

    return cycles.map((c) => {
      const agg = byCycle.get(c.id);
      return {
        ...c,
        payslipCount: agg?._count?._all ?? c._count?.payslips ?? 0,
        netPayTotal: Number(agg?._sum?.netPay ?? 0),
        grossPayTotal: Number(agg?._sum?.grossPay ?? 0),
      };
    });
  }

  /** Bulk payroll run: computes gross/net + TDS for every active employee (or a selected subset) */
  async runPayroll(companyId: string, month: number, year: number, regime: 'old' | 'new' = 'new', employeeIds?: string[], userId?: string) {
    const cycle = await this.openCycle(companyId, month, year);

    if (cycle.status === 'locked') throw new BadRequestException('Payroll cycle is locked');

    // Group-wide (HR admin / super admin) runs span every company in the group;
    // otherwise scope strictly to the caller's company. The admin UI's employee
    // picker lists all group employees for group-wide users, so scoping the run to
    // the caller's company would silently produce a processed cycle with 0 payslips.
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;

    const periodEnd = new Date(year, month, 1);
    const declarationYear = financialYearLabel(month, year);

    const employees = await this.prisma.employee.findMany({
      where: {
        status: 'active',
        isSystem: false,
        ...(groupWide ? {} : { companyId }),
        ...(employeeIds?.length ? { id: { in: employeeIds } } : {}),
      },
      include: { 
        company: true,
        // Only revisions already effective at the end of the pay period may be
        // used; a future-dated revision must not be applied early.
        salaryStructures: {
          where: { effectiveFrom: { lt: periodEnd } },
          orderBy: { effectiveFrom: 'desc' },
          take: 1,
        },
        taxDeclarations: {
          where: { financialYear: declarationYear, status: 'approved' },
          select: { section: true, description: true, approvedAmount: true, declaredAmount: true },
        },
        adminInfo: true,
        attendanceLog: {
          where: {
            date: {
              gte: new Date(year, month - 1, 1),
              lt: new Date(year, month, 1)
            }
          }
        },
        shiftAssignment: {
          where: {
            effectiveFrom: {
              lt: new Date(year, month, 1)
            }
          },
          include: { shift: true }
        }
      },
    });

    if (employees.length === 0) {
      throw new BadRequestException('No eligible employees found for this payroll run. Check the company scope, employee status, and that salary structures exist.');
    }

    // Holiday calendar: fetched per employee company plus shared `group_parent`
    // holidays so operating subsidiaries inherit group holidays alongside their own.
    const parentIds = await getGroupParentCompanyIds(this.prisma);
    const parentIdSet = new Set(parentIds);
    const monthHolidays = await this.prisma.holiday.findMany({
      where: { date: { gte: new Date(year, month - 1, 1), lt: new Date(year, month, 1) } },
    });
    const holidaysByCompany = new Map<string, any[]>();
    for (const h of monthHolidays) {
      const list = holidaysByCompany.get(h.companyId) || [];
      list.push(h);
      holidaysByCompany.set(h.companyId, list);
    }
    const parentHolidays = parentIds.flatMap((pid) => holidaysByCompany.get(pid) || []);

    // Second-Saturday-off policy per employee company (6-day weeks), global fallback.
    const empCompanyIds = [...new Set(employees.map((e) => e.companyId).filter(Boolean))];
    const satPolicies = await this.prisma.attendancePolicy.findMany({
      where: { companyId: { in: empCompanyIds }, key: 'custom.secondSaturdayOff' },
      select: { companyId: true, value: true },
    });
    const satPolicyGlobal = await this.prisma.attendancePolicy.findFirst({
      where: { key: 'custom.secondSaturdayOff' },
      select: { value: true },
    });
    const secondSatByCompany = new Map(satPolicies.map((p) => [p.companyId, p.value === 'true']));

    // Monthly late allowance per employee company (default 6): lates beyond it become
    // half-day LOP days. Mirrors the attendance summary's lateLop count.
    const latePolicies = await this.prisma.attendancePolicy.findMany({
      where: { companyId: { in: empCompanyIds }, key: 'custom.maxLatesPerMonth' },
      select: { companyId: true, value: true },
    });
    const latePolicyGlobal = await this.prisma.attendancePolicy.findFirst({
      where: { key: 'custom.maxLatesPerMonth' },
      select: { value: true },
    });
    const maxLatesByCompany = new Map(
      latePolicies.map((p) => [p.companyId, Number(p.value ?? MAX_LATES_FALLBACK)]),
    );
    const maxLatesFor = (c?: string | null) =>
      maxLatesByCompany.get(c ?? '') ?? Number(latePolicyGlobal?.value ?? MAX_LATES_FALLBACK);

    // Fetch all additional payouts for this month/year in bulk
    const allPayouts = await this.prisma.additionalPayout.findMany({
      where: { ...(groupWide ? {} : { employee: { companyId } }), month, year },
    });
    const payoutsByEmployee = new Map<string, number>();
    for (const p of allPayouts) {
      payoutsByEmployee.set(p.employeeId, (payoutsByEmployee.get(p.employeeId) || 0) + Number(p.amount));
    }

    const monthStart = new Date(year, month - 1, 1);
    const monthEnd = new Date(year, month, 1);

    // Snapshot the company identity used on this run: payslips carry the
    // company at generation time so historical payslips stay accurate even if
    // company details change later (multi-company).
    const companySnapshot = await this.prisma.company.findFirst({
      where: { id: companyId },
      select: {
        id: true, name: true, legalName: true, displayName: true, logoUrl: true,
        gstNumber: true, panNumber: true, tanNumber: true, cinNumber: true,
        address: true, city: true, state: true, pincode: true, country: true,
        phone: true, email: true, website: true,
      },
    });

    // Count working days in a date range based on workingDaysPerWeek
    const countWorkingDays = (from: Date, to: Date, workingDaysPerWeek: number) => {
      let workingDays = 0;
      for (let day = new Date(from); day < to; day.setDate(day.getDate() + 1)) {
        const dayOfWeek = day.getDay(); // 0 is Sunday, 6 is Saturday
        if (workingDaysPerWeek === 5 && dayOfWeek >= 1 && dayOfWeek <= 5) workingDays++;
        else if (workingDaysPerWeek === 6 && dayOfWeek >= 1 && dayOfWeek <= 6) workingDays++;
        else if (workingDaysPerWeek === 7) workingDays++;
      }
      return workingDays;
    };

let payslipCount = 0;
    const updated = await this.prisma.$transaction(async (tx) => {
      for (const emp of employees) {
        const structure = emp.salaryStructures[0];
        if (!structure) continue;
        const wdPerWeek = emp.workingDaysPerWeek ?? 5;

        const gross = Number(structure.basic) + Number(structure.hra) + Number(structure.da) + Number(structure.conveyance) +
          Number(structure.medical) + Number(structure.specialAllowance);

        // LOP Calculation mirrors the attendance calendar: net working days = Monday-Saturday
        // (or specified 5/7-day week) minus second Saturdays (policy) minus holidays that fall
        // on working days. Paid days only count real attendance (present/late/half_day/on_leave)
        // — nightly auto-backfilled 'absent' placeholder rows must NOT count as paid days.
        const ownHolidays = holidaysByCompany.get(emp.companyId) || [];
        const holidaySource = parentIdSet.has(emp.companyId) ? ownHolidays : [...ownHolidays, ...parentHolidays];
        const holidayKey = (d: Date) =>
          `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const holidaySet = new Set(holidaySource.map((h) => holidayKey(h.date)));
        const secondSatOff = secondSatByCompany.has(emp.companyId)
          ? secondSatByCompany.get(emp.companyId)!
          : satPolicyGlobal?.value === 'true';

        const isNetWorkingDay = (d: Date) => {
          const dow = d.getDay();
          if (dow === 0) return false; // Sunday
          if (dow === 6) {
            if (wdPerWeek !== 6) return false; // Saturday only for 6-day week
            // Employee override (2nd / 4th / none) wins over the company 2nd-Saturday policy.
            const saturdayOff = resolveSaturdayWeeklyOff({
              date: d,
              workingDaysPerWeek: wdPerWeek,
              employeeRule: (emp as any).saturdayOffRule,
              effectiveFrom: (emp as any).saturdayOffEffectiveFrom,
              companySecondSatOff: secondSatOff,
            });
            if (saturdayOff.isOff) return false;
          }
          return true;
        };

        const daysInMonth = new Date(year, month, 0).getDate();
        let totalWorkingDays = 0;
        for (let i = 1; i <= daysInMonth; i++) {
          if (isNetWorkingDay(new Date(year, month - 1, i))) totalWorkingDays++;
        }

        // Configured holidays are working days for the monthly/payroll calculation and
        // are paid even when the employee does not punch. A holiday on a weekly off
        // (Sunday, a non-6-day Saturday, or a 2nd Saturday under the policy) is not a
        // working day and is never counted here.
        const holidayPaidDays = new Set(
          Array.from(holidaySet)
            .map((k) => {
              const [yy, mm, dd] = k.split('-').map(Number);
              return { d: new Date(yy, mm - 1, dd) };
            })
            .filter(({ d }) => {
              const dow = d.getDay();
              if (dow === 0) return false;
              if (dow === 6) {
                if (wdPerWeek !== 6) return false;
                const saturdayOff = resolveSaturdayWeeklyOff({
                  date: d,
                  workingDaysPerWeek: wdPerWeek,
                  employeeRule: (emp as any).saturdayOffRule,
                  effectiveFrom: (emp as any).saturdayOffEffectiveFrom,
                  companySecondSatOff: secondSatOff,
                });
                if (saturdayOff.isOff) return false;
              }
              return true;
            })
            .map(({ d }) => d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate()),
        );

        const paidStatuses = new Set(['present', 'late', 'half_day', 'on_leave']);
        // Dedupe by stored calendar date (UTC) — multiple punches per day count once.
        // A holiday the employee worked counts once: the punch is paid as worked, and
        // the same date is not paid a second time as a paid holiday.
        const paidCalendarDays = new Set(
          emp.attendanceLog
            .filter((log) => paidStatuses.has(log.status) && isNetWorkingDay(log.date))
            .map((log) => log.date.getUTCFullYear() * 10000 + (log.date.getUTCMonth() + 1) * 100 + log.date.getUTCDate()),
        );
        const paidDays = new Set([...paidCalendarDays, ...holidayPaidDays]).size;
        const holidayDays = holidayPaidDays.size;
        const baseLopDays = Math.max(0, totalWorkingDays - paidDays);

        // Late allowance: lates beyond the monthly allowance (chronological) become
        // half-day LOP. Penalized lates are still worked/paid days (so they are in
        // paidDays above) and simply add 0.5 days of LOP each.
        const lateDayKeys = [
          ...new Set(
            emp.attendanceLog
              .filter((log) => log.status === 'late' && isNetWorkingDay(log.date))
              .map((log) => holidayKey(log.date)),
          ),
        ].sort();
        const latePenalty = computeLatePenalty(lateDayKeys, maxLatesFor(emp.companyId));
        const lateLopCount = latePenalty.penalizedCount;
        const lateLopDays = 0.5 * lateLopCount;
        const lopDays = baseLopDays + lateLopDays;
        let lopAmount = totalWorkingDays > 0 ? (gross / totalWorkingDays) * lopDays : 0;

        // Safety Clamp: LOP cannot exceed gross salary & rounded to nearest rupee
        lopAmount = Math.round(Math.min(lopAmount, gross));

        // Shift Allowance: per-day allowance × working days the assignment covers in the month
        let totalShiftAllowance = 0;
        for (const sa of emp.shiftAssignment) {
          if (sa.shift && sa.shift.allowance) {
            const overlapStart = sa.effectiveFrom > monthStart ? sa.effectiveFrom : monthStart;
            if (overlapStart < monthEnd) {
              const coveredDays = countWorkingDays(overlapStart, monthEnd, wdPerWeek);
              totalShiftAllowance += Number(sa.shift.allowance) * coveredDays;
            }
          }
        }
        totalShiftAllowance = Math.round(totalShiftAllowance);

        // Add shift allowance to gross
        const grossWithAllowance = gross + totalShiftAllowance;

        // H1: Include additional payouts (bonus, overtime pay, etc.)
        const additionalPay = Math.round(payoutsByEmployee.get(emp.id) || 0);

        // H2: Auto-compute statutory deductions only when enabled
        const adminInfo = emp.adminInfo;
        const useManualPf = adminInfo?.pfAsPerGovt === false;
        const useManualEsi = adminInfo?.esicApplicable === false;
        const pfDeduction = Math.round(useManualPf
          ? Number(structure.pfDeduction || 0)
          : computePF(Number(structure.basic)));
        const esiDeduction = Math.round(useManualEsi
          ? Number(structure.esiDeduction || 0)
          : computeESI(gross));
        const pt = Math.round(Number(structure.ptDeduction));

        // Income tax (TDS). Old-regime declarations only affect the old regime;
        // passing them is harmless for the new regime because it ignores them.
        const declarations = summarizeTaxDeclarations(emp.taxDeclarations ?? []);
        const taxInput: TaxInput = {
          basic: Number(structure.basic),
          hra: Number(structure.hra),
          da: Number(structure.da),
          conveyance: Number(structure.conveyance),
          medical: Number(structure.medical),
          specialAllowance: Number(structure.specialAllowance),
          rentPaid: declarations.rentPaid,
          cityType: declarations.cityType,
          section80C: declarations.section80C,
          section80D: declarations.section80D,
          homeLoanInterest: declarations.homeLoanInterest,
          regime,
        };
        const taxResult = computeIncomeTax(taxInput);
        const tdsMonthly = Math.round(taxResult.tdsPerMonth);

        const totalDeductions = Math.round(pfDeduction + esiDeduction + pt + tdsMonthly + lopAmount);
        // H1: Gross includes additional payouts; net cannot go below zero
        const grossTotal = Math.round(grossWithAllowance + additionalPay);
        const net = Math.round(Math.max(0, grossTotal - totalDeductions));

        // Upsert payslip for this cycle
        const existing = await tx.payslip.findFirst({
          where: { employeeId: emp.id, payrollCycleId: cycle.id },
        });

        const breakdown = {
          basic: Number(structure.basic),
          hra: Number(structure.hra),
          da: Number(structure.da),
          conveyance: Number(structure.conveyance),
          medical: Number(structure.medical),
          specialAllowance: Number(structure.specialAllowance),
          shiftAllowance: totalShiftAllowance,
          additionalPayout: additionalPay,
          pfDeduction,
          esiDeduction,
          ptDeduction: pt,
          tdsMonthly: Math.round(tdsMonthly),
          taxRegime: regime,
          taxableAnnual: taxResult.taxableIncome,
          effectiveTaxRate: taxResult.effectiveRate,
          lopDays,
          lateLopDays: Math.round(lateLopDays * 100) / 100,
          lateLopCount,
          lopAmount: Math.round(lopAmount),
          totalWorkingDays,
          paidDays,
          holidayDays,
          paidHolidays: holidayDays,
        };

        const empComp = emp.company;
        const empCompanySnapshot = empComp ? {
          id: empComp.id,
          name: empComp.name,
          legalName: empComp.legalName,
          displayName: empComp.displayName,
          logoUrl: empComp.logoUrl,
          gstNumber: empComp.gstNumber,
          panNumber: empComp.panNumber,
          tanNumber: empComp.tanNumber,
          cinNumber: empComp.cinNumber,
          address: empComp.address,
          city: empComp.city,
          state: empComp.state,
          pincode: empComp.pincode,
          country: empComp.country,
          phone: empComp.phone,
          email: empComp.email,
          website: empComp.website,
        } : companySnapshot;

        if (existing) {
          await tx.payslip.update({
            where: { id: existing.id },
            data: {
              companyId: emp.companyId || companyId,
              companySnapshot: (empCompanySnapshot as any) ?? undefined,
              grossPay: grossTotal,
              totalDeductions,
              netPay: net,
              breakdown: breakdown as any,
            },
          });
        } else {
          await tx.payslip.create({
            data: {
              employeeId: emp.id,
              payrollCycleId: cycle.id,
              companyId: emp.companyId || companyId,
              companySnapshot: (empCompanySnapshot as any) ?? undefined,
              grossPay: grossTotal,
              totalDeductions,
              netPay: net,
              breakdown: breakdown as any,
            },
          });
          payslipCount++;
        }
      }

      return tx.payrollCycle.update({ where: { id: cycle.id }, data: { status: 'processed' } });
    }, { timeout: 60000 });
    return { cycle: updated, payslipCount };
  }
  async getPayslips(companyId: string, employeeId: string, userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const employee = await this.prisma.employee.findFirst({
      where: groupWide ? { id: employeeId } : { id: employeeId, companyId },
    });
    if (!employee) throw new NotFoundException('Employee not found in this company');
    const items = await this.prisma.payslip.findMany({
      where: { employeeId },
      include: { payrollCycle: true },
      orderBy: { generatedAt: 'desc' },
    });
    return items.map(p => ({
      ...p,
      grossPay: Math.round(Number(p.grossPay || 0)),
      totalDeductions: Math.round(Number(p.totalDeductions || 0)),
      netPay: Math.round(Number(p.netPay || 0)),
    }));
  }

  async getPayslipDetail(companyId: string, payslipId: string, userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const payslip = await this.prisma.payslip.findFirst({
      where: groupWide ? { id: payslipId } : { id: payslipId, employee: { companyId } },
      include: {
        payrollCycle: true,
        employee: {
          select: {
            firstName: true, lastName: true, employeeCode: true, email: true,
            aadhaar: true, pan: true, uan: true, pfNumber: true, joiningDate: true,
            paymentInfo: true, bankAccountNumber: true, bankIfsc: true,
            department: { select: { name: true } },
            designation: { select: { title: true } },
            company: {
              select: {
                id: true,
                name: true,
                legalName: true,
                displayName: true,
                logoUrl: true,
                address: true,
                city: true,
                state: true,
                country: true,
                pincode: true,
                gstNumber: true,
                panNumber: true,
                cinNumber: true,
                tanNumber: true,
                phone: true,
                email: true,
                website: true,
              },
            },
          },
        },
      },
    });
    if (!payslip) throw new NotFoundException('Payslip not found');
    if (payslip.employee) {
      payslip.employee = decryptPiiFields(payslip.employee);
      payslip.employee.paymentInfo = decryptNestedPii(payslip.employee.paymentInfo as any, 'paymentInfo');
    }
    return {
      ...payslip,
      grossPay: Math.round(Number(payslip.grossPay || 0)),
      totalDeductions: Math.round(Number(payslip.totalDeductions || 0)),
      netPay: Math.round(Number(payslip.netPay || 0)),
    };
  }

  /** Compute tax preview without running payroll — used by frontend calculator */
  computeTaxPreview(input: TaxInput) {
    return computeIncomeTax(input);
  }

  async getAttendanceSummary(companyId: string, month: number, year: number, userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const start = new Date(year, month - 1, 1);
    const end = new Date(year, month, 1);

    const parentIds = await getGroupParentCompanyIds(this.prisma);
    const parentIdSet = new Set(parentIds);
    const holidayFilter = groupWide ? undefined : await holidayCompanyFilter(this.prisma, companyId, parentIds);
    const holidays = await this.prisma.holiday.findMany({
      where: groupWide ? { date: { gte: start, lt: end } } : { companyId: holidayFilter, date: { gte: start, lt: end } }
    });
    const [employees, logs, cycle] = await Promise.all([
      this.prisma.employee.findMany({
        where: {
          ...(groupWide ? {} : { companyId }),
          status: 'active',
          isSystem: false,
        },
        select: {
          id: true,
          employeeCode: true,
          firstName: true,
          lastName: true,
          workingDaysPerWeek: true,
          saturdayOffRule: true,
          saturdayOffEffectiveFrom: true,
          companyId: true,
          department: { select: { name: true } },
          company: { select: { name: true, displayName: true } },
        }
      }),
      this.prisma.attendanceLog.findMany({ where: groupWide ? { date: { gte: start, lt: end } } : { employee: { companyId }, date: { gte: start, lt: end } } }),
      this.prisma.payrollCycle.findFirst({ where: { companyId, month, year } }),
    ]);

    const logsByEmployee = new Map<string, typeof logs>();
    for (const log of logs) {
      const list = logsByEmployee.get(log.employeeId) || [];
      list.push(log);
      logsByEmployee.set(log.employeeId, list);
    }

    // Saturday-off policy per company (6-day weeks), same source as the payroll run.
    const previewCompanyIds = [...new Set(employees.map((e) => e.companyId).filter(Boolean))];
    const previewSatPolicies = await this.prisma.attendancePolicy.findMany({
      where: { companyId: { in: previewCompanyIds }, key: 'custom.secondSaturdayOff' },
      select: { companyId: true, value: true },
    });
    const previewSatGlobal = await this.prisma.attendancePolicy.findFirst({
      where: { key: 'custom.secondSaturdayOff' },
      select: { value: true },
    });
    const previewSatByCompany = new Map(previewSatPolicies.map((p) => [p.companyId, p.value === 'true']));

    const countWorkingDays = (from: Date, to: Date, emp: (typeof employees)[number]) => {
      const wd = emp.workingDaysPerWeek ?? 5;
      const companySecondSatOff = previewSatByCompany.has(emp.companyId)
        ? previewSatByCompany.get(emp.companyId)!
        : previewSatGlobal?.value === 'true';
      let workingDays = 0;
      for (let day = new Date(from); day < to; day.setDate(day.getDate() + 1)) {
        const dayOfWeek = day.getDay();
        if (wd === 7) {
          workingDays++;
        } else if (dayOfWeek >= 1 && dayOfWeek <= 5) {
          workingDays++;
        } else if (dayOfWeek === 6 && wd === 6) {
          const saturdayOff = resolveSaturdayWeeklyOff({
            date: day,
            workingDaysPerWeek: wd,
            employeeRule: emp.saturdayOffRule,
            effectiveFrom: emp.saturdayOffEffectiveFrom,
            companySecondSatOff,
          });
          if (!saturdayOff.isOff) workingDays++;
        }
      }
      return workingDays;
    };

    // Monthly late allowance (default 6) so the preview can show half-LOP lates too.
    const maxLatesPolicies = await this.prisma.attendancePolicy.findMany({
      where: { key: 'custom.maxLatesPerMonth' },
      select: { companyId: true, value: true },
    });
    const maxLatesByCompany = new Map(
      maxLatesPolicies.map((p) => [p.companyId, Number(p.value ?? MAX_LATES_FALLBACK)]),
    );
    const maxLatesGlobal = await this.prisma.attendancePolicy.findFirst({
      where: { key: 'custom.maxLatesPerMonth' },
      select: { value: true },
    });
    const allowFor = (c?: string | null) =>
      maxLatesByCompany.get(c ?? '') ?? Number(maxLatesGlobal?.value ?? MAX_LATES_FALLBACK);

    return employees.map((emp) => {
      const wd = emp.workingDaysPerWeek ?? 5;
      const companySecondSatOff = previewSatByCompany.has(emp.companyId)
        ? previewSatByCompany.get(emp.companyId)!
        : previewSatGlobal?.value === 'true';
      const isWorkingDay = (d: Date) => {
        // Attendance dates are stored as UTC midnight; work with that same calendar day.
        const cal = new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
        const dow = cal.getDay();
        if (wd === 7) return true;
        if (dow === 0) return false;
        if (dow === 6) {
          if (wd !== 6) return false;
          const saturdayOff = resolveSaturdayWeeklyOff({
            date: cal,
            workingDaysPerWeek: wd,
            employeeRule: emp.saturdayOffRule,
            effectiveFrom: emp.saturdayOffEffectiveFrom,
            companySecondSatOff,
          });
          if (saturdayOff.isOff) return false;
        }
        return true;
      };
      const empLogs = logsByEmployee.get(emp.id) || [];
      const uniqueDays = new Map<number, (typeof logs)[number]>();
      for (const log of empLogs) {
        if (!isWorkingDay(log.date)) continue;
        const key = log.date.getUTCFullYear() * 10000 + log.date.getUTCMonth() * 100 + log.date.getUTCDate();
        const existing = uniqueDays.get(key);
        if (!existing) uniqueDays.set(key, log);
        else if (log.status === 'late' || log.status === 'half_day') uniqueDays.set(key, log);
      }
      const uniqueLogs = Array.from(uniqueDays.values());
      const present = uniqueLogs.filter((l) => l.status === 'present').length;
      const late = uniqueLogs.filter((l) => l.status === 'late').length;
      const halfDay = uniqueLogs.filter((l) => l.status === 'half_day').length;
      const onLeave = uniqueLogs.filter((l) => l.status === 'on_leave').length;
      const empHolidayDates = new Set(
        holidays
          .filter((h) => !emp.companyId || !h.companyId || h.companyId === emp.companyId || parentIdSet.has(h.companyId))
          .filter((h) => isWorkingDay(h.date))
          .map((h) => h.date.getUTCFullYear() * 10000 + h.date.getUTCMonth() * 100 + h.date.getUTCDate()),
      );
      const holidaysCount = empHolidayDates.size;
      const grossDays = countWorkingDays(start, end, emp);
      const totalDays = Math.max(0, grossDays - holidaysCount);
      const absent = Math.max(0, totalDays - present - late - halfDay - onLeave);

      const lateDayKeys = uniqueLogs
        .filter((l) => l.status === 'late')
        .map((l) => l.date.getUTCFullYear() * 10000 + (l.date.getUTCMonth() + 1) * 100 + l.date.getUTCDate())
        .map(String)
        .sort();
      const latePenalty = computeLatePenalty(lateDayKeys, allowFor(emp.companyId));

      return {
        ...emp,
        totalDays,
        present,
        late,
        lateLop: latePenalty.penalizedCount,
        maxLateAllowance: allowFor(emp.companyId),
        halfDay,
        onLeave,
        absent,
        holidays: holidaysCount,
        status: cycle?.status || 'pending',
      };
    });
  }

  async getPayouts(companyId: string, month: number, year: number, userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    return this.prisma.additionalPayout.findMany({
      where: {
        ...(groupWide ? {} : { employee: { companyId } }),
        month,
        year,
      },
      include: {
        employee: {
          select: {
            firstName: true,
            lastName: true,
            employeeCode: true,
            company: { select: { name: true, displayName: true } },
          },
        },
      },
    });
  }

  async addPayout(companyId: string, body: any, userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const employee = await this.prisma.employee.findFirst({
      where: groupWide ? { id: body.employeeId } : { id: body.employeeId, companyId },
      select: { id: true },
    });
    if (!employee) throw new NotFoundException('Employee not found in this company');
    return this.prisma.additionalPayout.create({
      data: {
        employeeId: body.employeeId,
        month: body.month,
        year: body.year,
        type: body.type,
        amount: body.amount,
        notes: body.notes
      }
    });
  }

  async deletePayout(companyId: string, id: string, userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const payout = await this.prisma.additionalPayout.findFirst({
      where: groupWide ? { id } : { id, employee: { companyId } },
    });
    if (!payout) throw new NotFoundException('Payout not found');
    return this.prisma.additionalPayout.delete({ where: { id } });
  }

  async getCyclePayslips(companyId: string, cycleId: string, userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const cycle = await this.prisma.payrollCycle.findFirst({
      where: groupWide ? { id: cycleId } : { id: cycleId, companyId },
    });
    if (!cycle) throw new NotFoundException('Payroll cycle not found');
    return this.prisma.payslip.findMany({
      where: { payrollCycleId: cycleId },
      orderBy: { generatedAt: 'desc' },
      include: {
        employee: {
          select: {
            firstName: true,
            lastName: true,
            employeeCode: true,
            department: { select: { name: true } },
            company: { select: { name: true, displayName: true } },
          },
        },
      },
    });
  }

  async sendPayslips(companyId: string, cycleId: string, userId?: string) {
    const groupWide = userId ? await isGroupWideUser(this.prisma, userId) : false;
    const cycle = await this.prisma.payrollCycle.findFirst({
      where: groupWide ? { id: cycleId } : { id: cycleId, companyId },
    });
    if (!cycle) throw new NotFoundException('Payroll cycle not found');

    const payslips = await this.prisma.payslip.findMany({
      where: { payrollCycleId: cycleId },
      include: { employee: { select: { email: true, firstName: true, lastName: true, employeeCode: true } } },
    });
    if (!payslips.length) throw new BadRequestException('No payslips exist in this cycle');

    if (!this.mail.isConfigured()) {
      throw new BadRequestException('Email is not configured. Set SMTP_HOST to send payslips.');
    }

    const failures: Array<{ employeeCode: string; reason: string }> = [];
    let sent = 0;
    for (const p of payslips) {
      const email = p.employee?.email;
      if (!email) {
        failures.push({ employeeCode: p.employee?.employeeCode || 'unknown', reason: 'No email on file' });
        continue;
      }
      try {
        const snap: any = p.companySnapshot;
        const companyLabel = snap?.legalName || snap?.displayName || snap?.name;
        await this.mail.send({
          to: email,
          subject: `Payslip — ${cycle.month}/${cycle.year} — ${p.employee.firstName} ${p.employee.lastName || ''}${companyLabel ? ` (${companyLabel})` : ''}`,
          html: this.buildPayslipEmailHtml(p, cycle),
        });
        sent++;
      } catch (err) {
        failures.push({ employeeCode: p.employee.employeeCode, reason: (err as Error).message });
      }
    }

    return { success: sent === payslips.length, sent, total: payslips.length, failures };
  }

  private buildPayslipEmailHtml(payslip: any, cycle: any): string {
    const gross = Number(payslip.grossPay);
    const deductions = Number(payslip.totalDeductions);
    const net = Number(payslip.netPay);
    const money = (v: number) => v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `
      <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto;">
        <h2>Payslip — ${cycle.month}/${cycle.year}</h2>
        <p>Hi ${payslip.employee.firstName},</p>
        <p>Your payslip for ${cycle.month}/${cycle.year} is ready.</p>
        <table style="border-collapse: collapse; width: 100%; margin-top: 16px;">
          <tr><td style="padding: 6px 0;">Gross pay</td><td style="text-align: right;">₹${money(gross)}</td></tr>
          <tr><td style="padding: 6px 0;">Total deductions</td><td style="text-align: right;">₹${money(deductions)}</td></tr>
          <tr><td style="padding: 6px 0; border-top: 1px solid #ccc;"><strong>Net pay</strong></td><td style="text-align: right; border-top: 1px solid #ccc;"><strong>₹${money(net)}</strong></td></tr>
        </table>
        <p style="margin-top: 20px; color: #666; font-size: 12px;">This is an automated message — please do not reply.</p>
      </div>`;
  }
}


