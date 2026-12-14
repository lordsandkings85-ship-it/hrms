# 04 — Resend OTP Configuration Guide

## Purpose
Resend is used **strictly** for transactional OTP verification emails (`EmployeeEmailOtp`) confirming mailbox ownership before OAuth authorization—never to spoof employee `From` addresses on daily checkout reports.

## Setup Steps
1. Verify your company sending domain in Resend (e.g., `lordsandkingsagro.com` SPF/DKIM DNS records).
2. Create a backend-only API key in Resend with send permissions.
3. Configure backend environment variables (never expose via `VITE_*`):
   - `RESEND_API_KEY="re_..."`
   - `RESEND_FROM_EMAIL="Workora HRMS <noreply@lordsandkingsagro.com>"`

## Security Rules Implemented (`ResendOtpService`)
- Cryptographically random 6-digit code (`crypto.randomInt(100000, 1000000)`).
- Stored solely as HMAC-SHA256 digest (`TokenCryptoService.hashSecret`); plaintext OTP is never logged or returned.
- 5-minute TTL, single-use (`consumedAt`), max 5 failed attempts per challenge, 60-second resend cooldown, rate limits per employee (`5/15m`), normalized email (`5/15m`), and IP (`15/15m`).
- Issuing a new challenge invalidates prior unconsumed challenges.
