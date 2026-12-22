import { Injectable } from '@nestjs/common';

export type ApprovalRequestType =
  | 'LEAVE'
  | 'TEST_LEAVE'
  | 'PERMISSION'
  | 'REGULARIZATION'
  | 'SHIFT_CHANGE'
  | 'COMP_OFF'
  | 'OVERTIME';

export interface ApprovalRequestDetailItem {
  label: string;
  value: string;
}

export interface ApprovalRequestSummary {
  requestType: ApprovalRequestType;
  requestId: string;
  companyId: string;
  employeeId: string;
  employeeName: string;
  employeeCode?: string | null;
  department?: string | null;
  companyName?: string | null;
  status: string; // pending | approved | rejected | cancelled | ...
  title: string;
  summaryLine: string;
  details: ApprovalRequestDetailItem[];
  reason?: string | null;
}

export interface ApprovalRequestHandler {
  getSummary(requestId: string): Promise<ApprovalRequestSummary | null>;
  approve(
    requestId: string,
    companyId: string,
    approverId: string,
    note?: string,
  ): Promise<unknown>;
  reject(
    requestId: string,
    companyId: string,
    approverId: string,
    reason: string,
  ): Promise<unknown>;
}

/**
 * Decoupled handler registry allowing domain services (Leave, Permission, Attendance,
 * Shifts, EmployeeServices) to register approve/reject hooks on module startup without
 * creating circular NestJS module imports back into EmailIntegrationModule.
 */
@Injectable()
export class ApprovalActionRegistryService {
  private readonly handlers = new Map<ApprovalRequestType, ApprovalRequestHandler>();

  register(type: ApprovalRequestType, handler: ApprovalRequestHandler): void {
    this.handlers.set(type, handler);
  }

  getHandler(type: ApprovalRequestType): ApprovalRequestHandler | undefined {
    return this.handlers.get(type);
  }

  hasHandler(type: ApprovalRequestType): boolean {
    return this.handlers.has(type);
  }
}
