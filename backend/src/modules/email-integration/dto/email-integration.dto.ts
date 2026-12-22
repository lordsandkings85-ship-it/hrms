import { ArrayMaxSize, IsArray, IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength } from 'class-validator';

export class RequestOtpDto {
  @IsEmail()
  email!: string;

  @IsOptional()
  @IsIn(['GMAIL', 'MICROSOFT'])
  provider?: 'GMAIL' | 'MICROSOFT';
}

export class VerifyOtpDto {
  @IsEmail()
  email!: string;

  @IsString()
  @Matches(/^\d{6}$/, { message: 'OTP must be a 6-digit code' })
  otp!: string;
}

export class UpdateEmployeeCcDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsEmail({}, { each: true })
  ccRecipients?: string[];

  @IsOptional()
  @IsBoolean()
  useCompanyDefaults?: boolean;
}

export class UpdateCompanyEmailSettingsDto {
  @IsOptional()
  @IsBoolean()
  autoSendEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  sendRequestApprovalEmails?: boolean;

  @IsOptional()
  @IsBoolean()
  employeeCanEditCc?: boolean;

  @IsOptional()
  @IsBoolean()
  requireConnectedMailbox?: boolean;

  @IsOptional()
  @IsBoolean()
  requireOtpVerification?: boolean;

  @IsOptional()
  @IsBoolean()
  gmailEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  microsoftEnabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  permittedCcDomains?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  reportTemplateHeader?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reportTemplateFooter?: string;

  @IsOptional()
  @IsBoolean()
  testMode?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(254)
  testRecipientOverride?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsEmail({}, { each: true })
  defaultCcRecipients?: string[];
}

export class AdminDisconnectDto {
  @IsOptional()
  @IsString()
  @MinLength(3)
  @MaxLength(300)
  reason?: string;
}

export class UpdateOAuthAppCredentialsDto {
  @IsOptional()
  @IsString()
  @MaxLength(250)
  googleClientId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  googleClientSecret?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  googleRedirectUri?: string;

  @IsOptional()
  @IsBoolean()
  clearGoogle?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(250)
  microsoftClientId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  microsoftClientSecret?: string;

  @IsOptional()
  @IsString()
  @MaxLength(150)
  microsoftTenantId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  microsoftRedirectUri?: string;

  @IsOptional()
  @IsBoolean()
  clearMicrosoft?: boolean;

  @IsOptional()
  @IsBoolean()
  applyToAllCompanies?: boolean;
}

export class TestEmailDto {
  @IsOptional()
  @IsIn(['report', 'leave', 'both'])
  kind?: 'report' | 'leave' | 'both';
}

export class AdminTestLeaveEmailDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  employeeId?: string;
}

export class UpdateManagementReplyConfigDto {
  @IsOptional()
  @IsEmail()
  fromEmail?: string;

  @IsOptional()
  @IsIn(['AUTO', 'RESEND', 'SMTP'])
  transportMode?: 'AUTO' | 'RESEND' | 'SMTP';

  @IsOptional()
  @IsString()
  @MaxLength(300)
  resendApiKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  smtpHost?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(65535)
  smtpPort?: number;

  @IsOptional()
  @IsBoolean()
  smtpSecure?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(254)
  smtpUser?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  smtpPass?: string;

  @IsOptional()
  @IsBoolean()
  clearConfig?: boolean;

  @IsOptional()
  @IsBoolean()
  applyToAllCompanies?: boolean;
}

export class TestReplyEmailDto {
  @IsOptional()
  @IsString()
  @MaxLength(100)
  employeeId?: string;

  @IsOptional()
  @IsEmail()
  toEmail?: string;
}

export class ConfirmRequestActionDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  token?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  reason?: string;
}
