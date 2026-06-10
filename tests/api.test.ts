import { describe, expect, it, vi } from 'vitest';
import { CoreApi } from '../src/lib/api';

describe('CoreApi', () => {
  it('calls signature request path', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ id: 'abc', request_url: 'https://example.test/sign/abc' }),
    });
    vi.stubGlobal('fetch', fetchMock);
    const api = new CoreApi('https://core.test');
    await api.getSignatureRequest('abc');
    expect(fetchMock).toHaveBeenCalledWith('https://core.test/signature-requests/abc', expect.any(Object));
  });
});
