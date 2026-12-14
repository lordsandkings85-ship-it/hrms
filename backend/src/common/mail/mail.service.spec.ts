import { MailService } from './mail.service';
import * as dns from 'dns';
import * as nodemailer from 'nodemailer';

jest.mock('nodemailer', () => {
  const actual = jest.requireActual('nodemailer');
  return {
    ...actual,
    createTransport: jest.fn(actual.createTransport),
  };
});

describe('MailService', () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.clearAllMocks();
  });

  it('reports not configured when SMTP_HOST is unset', () => {
    delete process.env.SMTP_HOST;
    const service = new MailService();
    expect(service.isConfigured()).toBe(false);
  });

  it('reports configured when SMTP_HOST is set', () => {
    process.env.SMTP_HOST = 'smtp.example.com';
    process.env.SMTP_PORT = '587';
    const service = new MailService();
    expect(service.isConfigured()).toBe(true);
  });

  it('throws a clear error when sending without configuration', async () => {
    delete process.env.SMTP_HOST;
    const service = new MailService();
    await expect(
      service.send({ to: 'a@b.co', subject: 'Hi', html: '<p>Hi</p>' }),
    ).rejects.toThrow('SMTP is not configured');
  });

  it('sends via the injected transporter with from/to/cc/replyTo/subject/html', async () => {
    const sendMail = jest.fn(async () => ({ messageId: 'm1' }));
    const service = new MailService({ sendMail } as any);

    await service.send({
      to: 'hello@lordsandkingsagro.com',
      cc: ['chidambaram.ms@gmail.com', 'mickyrocky@gmail.com'],
      replyTo: 'emp@gmail.com',
      subject: 'Daily Work Report',
      html: '<p>Hi</p>',
      text: 'Hi',
    });

    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'hello@lordsandkingsagro.com',
        cc: ['chidambaram.ms@gmail.com', 'mickyrocky@gmail.com'],
        replyTo: 'emp@gmail.com',
        subject: 'Daily Work Report',
        html: '<p>Hi</p>',
        text: 'Hi',
        from: expect.any(String),
      }),
    );
  });

  it('verifies and sends via dynamic per-employee SMTP configuration', async () => {
    const sendMail = jest.fn(async () => ({ messageId: 'm2' }));
    const verify = jest.fn(async () => true);
    const close = jest.fn();
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ sendMail, verify, close });

    const service = new MailService();
    await service.verifyConfig({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      user: 'emp@gmail.com',
      pass: 'app-pass-16',
    });
    expect(verify).toHaveBeenCalledTimes(1);
    expect(close).toHaveBeenCalled();

    await service.sendWithConfig(
      { host: 'smtp.gmail.com', port: 465, secure: true, user: 'emp@gmail.com', pass: 'app-pass-16' },
      {
        from: '"Alice" <emp@gmail.com>',
        to: 'hello@lordsandkingsagro.com',
        cc: ['chidambaram.ms@gmail.com', 'mickyrocky@gmail.com'],
        subject: 'Daily Report',
        html: '<p>Done</p>',
      },
    );
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: '"Alice" <emp@gmail.com>',
        to: 'hello@lordsandkingsagro.com',
        cc: ['chidambaram.ms@gmail.com', 'mickyrocky@gmail.com'],
      }),
    );
  });

  it('prefers IPv4 host address with TLS SNI servername when IPv4 DNS resolves', async () => {
    const lookupSpy = jest
      .spyOn(dns.promises, 'lookup')
      .mockResolvedValue({ address: '142.250.4.108', family: 4 } as any);
    const verify = jest.fn(async () => true);
    const close = jest.fn();
    (nodemailer.createTransport as jest.Mock).mockReturnValue({ verify, close });

    const service = new MailService();
    await service.verifyConfig({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      user: 'emp@gmail.com',
      pass: 'app-pass',
    });

    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: '142.250.4.108',
        tls: { servername: 'smtp.gmail.com' },
      }),
    );
    lookupSpy.mockRestore();
  });
});
