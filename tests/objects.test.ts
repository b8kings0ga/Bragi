import { describe, expect, it } from 'vitest';
import { canonicalJson, createSkydiveBody } from '../src/lib/objects';

describe('canonicalJson', () => {
  it('sorts object keys deterministically', () => {
    expect(canonicalJson({ b: 2, a: 1 })).toBe(canonicalJson({ a: 1, b: 2 }));
  });

  it('omits undefined values', () => {
    expect(canonicalJson({ a: 1, b: undefined })).toBe('{"a":1}');
  });
});

describe('createSkydiveBody', () => {
  it('creates generic skydive activity body', () => {
    const body = createSkydiveBody({
      started_at: '2026-06-04T10:30',
      dz_name: 'Skydive Test',
      jump_number: 42,
      discipline: 'belly',
    });
    expect(body.activity_type).toBe('skydive');
    expect(body.dz_name).toBe('Skydive Test');
    expect(body.jump_number).toBe(42);
  });
});
