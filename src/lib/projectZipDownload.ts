export async function fetchVerifiedProjectZipBytes(): Promise<Uint8Array> {
  const tryBinary = async (): Promise<Uint8Array | null> => {
    try {
      const resp = await fetch('/api/export/zip', {
        credentials: 'include',
        cache: 'no-store',
      });
      if (!resp.ok) return null;
      const buf = new Uint8Array(await resp.arrayBuffer());
      if (buf.byteLength >= 4 && buf[0] === 0x50 && buf[1] === 0x4b) {
        return buf;
      }
      return null;
    } catch {
      return null;
    }
  };

  const binaryBytes = await tryBinary();
  if (binaryBytes) {
    return binaryBytes;
  }

  const b64Resp = await fetch('/api/export/zip-b64', {
    credentials: 'include',
    cache: 'no-store',
  });
  const contentType = (b64Resp.headers.get('content-type') || '').toLowerCase();
  if (!b64Resp.ok || contentType.includes('text/html')) {
    throw new Error(
      'O servidor ou proxy de acesso retornou HTML em vez do pacote ZIP. Recarregue a página autenticado ou baixe direto do servidor da VPS.'
    );
  }

  const data = (await b64Resp.json().catch(() => null)) as { base64?: string } | null;
  if (!data || typeof data.base64 !== 'string' || data.base64.length < 100) {
    throw new Error('Falha ao obter os bytes do pacote ZIP.');
  }

  const raw = atob(data.base64);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    bytes[i] = raw.charCodeAt(i);
  }
  if (bytes.byteLength < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new Error('Pacote ZIP recebido inválido (assinatura PK ausente).');
  }
  return bytes;
}

export async function downloadVerifiedProjectZip(filename = 'armhash-projeto.zip'): Promise<void> {
  const bytes = await fetchVerifiedProjectZipBytes();
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  try {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
}
