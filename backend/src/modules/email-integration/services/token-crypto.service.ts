import { Injectable } from '@nestjs/common';
import * as crypto from 'crypto';

const GCM_ALG = 'aes-256-gcm';
const IV_BYTES = 12;
const CURRENT_KEY_VERSION = 'k1';

/**
 * Versioned AES-256-GCM encryption for OAuth access/refresh tokens and PKCE verifiers.
 * Supports key rotation via EMAIL_TOKEN_ENCRYPTION_PREVIOUS_KEY -> EMAIL_TOKEN_ENCRYPTION_KEY
 * (falling back safely to ENCRYPTION_KEY when a dedicated token key is unset).
 */
@Injectable()
export class TokenCryptoService {
  private deriveKey(raw: string): Buffer {
    const trimmed = raw.trim();
    if (Buffer.byteLength(trimmed, 'utf8') === 32) {
      return Buffer.from(trimmed, 'utf8');
    }
    return crypto.createHash('sha256').update(trimmed).digest();
  }

  private getPrimaryKey(): Buffer {
    const raw =
      process.env.EMAIL_TOKEN_ENCRYPTION_KEY?.trim() ||
      process.env.ENCRYPTION_KEY?.trim();
    if (!raw || Buffer.byteLength(raw, 'utf8') < 16) {
      throw new Error(
        'EMAIL_TOKEN_ENCRYPTION_KEY (or ENCRYPTION_KEY) must be configured with at least 16 bytes',
      );
    }
    return this.deriveKey(raw);
  }

  private getCandidateKeys(): Buffer[] {
    const keys: Buffer[] = [this.getPrimaryKey()];
    const prev = process.env.EMAIL_TOKEN_ENCRYPTION_PREVIOUS_KEY?.trim();
    if (prev && Buffer.byteLength(prev, 'utf8') >= 16) {
      keys.push(this.deriveKey(prev));
    }
    const fallback = process.env.ENCRYPTION_KEY?.trim();
    if (
      fallback &&
      process.env.EMAIL_TOKEN_ENCRYPTION_KEY?.trim() &&
      Buffer.byteLength(fallback, 'utf8') >= 16
    ) {
      keys.push(this.deriveKey(fallback));
    }
    return keys;
  }

  private getHmacSecret(): Buffer {
    const raw =
      process.env.EMAIL_OAUTH_STATE_SECRET?.trim() ||
      process.env.JWT_ACCESS_SECRET?.trim() ||
      process.env.ENCRYPTION_KEY?.trim();
    if (!raw) {
      throw new Error('EMAIL_OAUTH_STATE_SECRET or JWT_ACCESS_SECRET is required');
    }
    return crypto.createHash('sha256').update(raw).digest();
  }

  /** Encrypt plaintext with fresh random 96-bit IV and AES-256-GCM auth tag. */
  encrypt(plaintext: string): string {
    const iv = crypto.randomBytes(IV_BYTES);
    const cipher = crypto.createCipheriv(GCM_ALG, this.getPrimaryKey(), iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${CURRENT_KEY_VERSION}:v2:${iv.toString('hex')}:${tag.toString('hex')}:${encrypted.toString('hex')}`;
  }

  /** Decrypt ciphertext; tries current key first, then rotation fallback keys. */
  decrypt(ciphertext: string): string {
    if (!ciphertext) throw new Error('Empty ciphertext');
    const parts = ciphertext.split(':');
    let ivHex: string | undefined;
    let tagHex: string | undefined;
    let payloadHex: string | undefined;

    if (parts.length === 5 && parts[1] === 'v2') {
      [, , ivHex, tagHex, payloadHex] = parts;
    } else if (parts.length === 4 && parts[0] === 'v2') {
      [, ivHex, tagHex, payloadHex] = parts;
    }

    if (!ivHex || !tagHex || !payloadHex) {
      throw new Error('Unsupported encrypted token format');
    }

    const iv = Buffer.from(ivHex, 'hex');
    const tag = Buffer.from(tagHex, 'hex');
    const payload = Buffer.from(payloadHex, 'hex');

    for (const key of this.getCandidateKeys()) {
      try {
        const decipher = crypto.createDecipheriv(GCM_ALG, key, iv);
        decipher.setAuthTag(tag);
        const out = Buffer.concat([decipher.update(payload), decipher.final()]);
        return out.toString('utf8');
      } catch {
        // Try next key during key-rotation window
      }
    }
    throw new Error('Unable to decrypt stored OAuth credential');
  }

  /** Constant-time HMAC-SHA256 digest for OTP codes and OAuth state tokens (never stored plaintext). */
  hashSecret(value: string, context: string): string {
    return crypto
      .createHmac('sha256', this.getHmacSecret())
      .update(`${context}:${value}`)
      .digest('hex');
  }

  constantTimeEqualsHex(a: string, b: string): boolean {
    if (!a || !b || a.length !== b.length) return false;
    return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  }

  randomToken(bytes = 32): string {
    return crypto.randomBytes(bytes).toString('base64url');
  }

  generatePkcePair(): { verifier: string; challenge: string } {
    const verifier = crypto.randomBytes(32).toString('base64url');
    const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
    return { verifier, challenge };
  }
}
