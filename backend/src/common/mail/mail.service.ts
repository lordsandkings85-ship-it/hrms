import { Injectable, Logger, Optional } from '@nestjs/common';
import * as dns from 'dns';
import * as net from 'net';
import * as nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';

export interface MailOptions {
  to: string | string[];
  cc?: string | string[];
  from?: string;
  replyTo?: string;
  subject: string;
  html: string;
  text?: string;
}

export interface SmtpConnectionConfig {
  host: string;
  port: number;
  secure?: boolean;
  user: string;
  pass: string;
}

@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private readonly transporter: Transporter | null;

  constructor(@Optional() transporter?: Transporter) {
    const host = process.env.SMTP_HOST;
    const port = Number(process.env.SMTP_PORT || 587);
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;
    if (transporter) {
      this.transporter = transporter;
    } else if (host) {
      this.transporter = nodemailer.createTransport({
        host,
        port,
        secure: port === 465,
        auth: user ? { user, pass: pass || '' } : undefined,
        connectionTimeout: 10000,
        greetingTimeout: 10000,
        socketTimeout: 15000,
      });
    } else {
      this.transporter = null;
    }
  }

  isConfigured(): boolean {
    return this.transporter !== null;
  }

  private async resolveIpv4Host(host: string): Promise<string> {
    if (!host || net.isIP(host)) return host;
    try {
      const res = await dns.promises.lookup(host, { family: 4 });
      return res?.address || host;
    } catch {
      return host;
    }
  }

  private async buildTransporter(config: SmtpConnectionConfig): Promise<Transporter> {
    const port = Number(config.port || 465);
    const secure = config.secure !== undefined ? config.secure : port === 465;
    const connectHost = await this.resolveIpv4Host(config.host);
    return nodemailer.createTransport({
      host: connectHost,
      port,
      secure,
      ...(connectHost !== config.host ? { tls: { servername: config.host } } : {}),
      auth: config.user ? { user: config.user, pass: config.pass } : undefined,
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 15000,
    });
  }

  async verifyConfig(config: SmtpConnectionConfig): Promise<void> {
    const transporter = await this.buildTransporter(config);
    try {
      await transporter.verify();
    } finally {
      transporter.close?.();
    }
  }

  async send(options: MailOptions): Promise<void> {
    if (!this.transporter) {
      throw new Error('SMTP is not configured. Set SMTP_HOST (and SMTP_USER/SMTP_PASS) to enable email.');
    }
    const from = options.from || process.env.SMTP_FROM || 'no-reply@workora.app';
    await this.transporter.sendMail({
      from,
      to: options.to,
      ...(options.cc ? { cc: options.cc } : {}),
      ...(options.replyTo ? { replyTo: options.replyTo } : {}),
      subject: options.subject,
      html: options.html,
      ...(options.text ? { text: options.text } : {}),
    });
    this.logger.log(`Email sent to ${Array.isArray(options.to) ? options.to.join(', ') : options.to}: ${options.subject}`);
  }

  async sendWithConfig(config: SmtpConnectionConfig, options: MailOptions): Promise<void> {
    const transporter = await this.buildTransporter(config);
    try {
      const from = options.from || config.user;
      await transporter.sendMail({
        from,
        to: options.to,
        ...(options.cc ? { cc: options.cc } : {}),
        ...(options.replyTo ? { replyTo: options.replyTo } : {}),
        subject: options.subject,
        html: options.html,
        ...(options.text ? { text: options.text } : {}),
      });
      this.logger.log(
        `Email sent via ${config.user} to ${Array.isArray(options.to) ? options.to.join(', ') : options.to}: ${options.subject}`,
      );
    } finally {
      transporter.close?.();
    }
  }
}
