import * as ed from '@noble/ed25519';
import { sha512 } from '@noble/hashes/sha2.js';
import { base64UrlToBytes, bytesToBase64Url, hexToBytes, utf8Bytes } from './encoding';
import type { Identity } from './types';

ed.hashes.sha512 = sha512;

const IDENTITY_KEY = 'divehubs.identity.v0';
const WARNING_KEY = 'divehubs.identity.warning.dismissed.v0';

export async function createIdentity(): Promise<Identity> {
  const seedBytes = ed.utils.randomSecretKey();
  const publicBytes = ed.getPublicKey(seedBytes);
  const privateBytes = new Uint8Array(64);
  privateBytes.set(seedBytes);
  privateBytes.set(publicBytes, 32);
  return {
    privateKey: bytesToBase64Url(privateBytes),
    publicKey: bytesToBase64Url(publicBytes),
    createdAt: new Date().toISOString(),
  };
}

export async function loadOrCreateIdentity(): Promise<{ identity: Identity; created: boolean }> {
  const stored = localStorage.getItem(IDENTITY_KEY);
  if (stored) {
    const identity = normalizeIdentity(JSON.parse(stored) as Identity);
    localStorage.setItem(IDENTITY_KEY, JSON.stringify(identity));
    return { identity, created: false };
  }
  const identity = await createIdentity();
  localStorage.setItem(IDENTITY_KEY, JSON.stringify(identity));
  return { identity, created: true };
}

export function isRecoveryWarningDismissed(): boolean {
  return localStorage.getItem(WARNING_KEY) === 'true';
}

export function dismissRecoveryWarning(): void {
  localStorage.setItem(WARNING_KEY, 'true');
}

export function signMessage(message: string, privateKeyHex: string): string {
  const privateBytes = decodePrivateKey(privateKeyHex);
  const signature = ed.sign(utf8Bytes(message), privateBytes.slice(0, 32));
  return bytesToBase64Url(signature);
}

export function verifyMessage(message: string, signatureHex: string, publicKeyHex: string): boolean {
  return ed.verify(decodeSignature(signatureHex), utf8Bytes(message), decodePublicKey(publicKeyHex));
}

function normalizeIdentity(identity: Identity): Identity {
  if (!looksHex(identity.publicKey) && !looksHex(identity.privateKey)) return identity;
  const seedBytes = hexToBytes(identity.privateKey).slice(0, 32);
  const publicBytes = hexToBytes(identity.publicKey);
  const privateBytes = new Uint8Array(64);
  privateBytes.set(seedBytes);
  privateBytes.set(publicBytes, 32);
  return {
    ...identity,
    privateKey: bytesToBase64Url(privateBytes),
    publicKey: bytesToBase64Url(publicBytes),
  };
}

function decodePrivateKey(value: string): Uint8Array {
  if (looksHex(value)) {
    const bytes = hexToBytes(value);
    if (bytes.length === 32) return bytes;
    return bytes.slice(0, 32);
  }
  const bytes = base64UrlToBytes(value);
  return bytes.length === 64 ? bytes.slice(0, 32) : bytes;
}

function decodePublicKey(value: string): Uint8Array {
  return looksHex(value) ? hexToBytes(value) : base64UrlToBytes(value);
}

function decodeSignature(value: string): Uint8Array {
  return looksHex(value) ? hexToBytes(value) : base64UrlToBytes(value);
}

function looksHex(value: string): boolean {
  return value.length % 2 === 0 && /^[0-9a-f]+$/i.test(value);
}
