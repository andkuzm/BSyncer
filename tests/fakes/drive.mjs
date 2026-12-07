// In-memory Google Drive (appDataFolder) covering the endpoints lib/drive.js calls.
// `hooks.afterWrite(file)` runs after every create/update — tests use it to inject another
// device's write at an exact moment.

export function createDrive() {
  const files = new Map();
  let nextId = 0;
  let clock = Date.parse('2026-01-01T00:00:00Z');
  const tick = () => new Date((clock += 1000)).toISOString();
  const hooks = { afterWrite: null };

  const meta = (f) => ({ id: f.id, name: f.name, size: String(f.content.length), modifiedTime: f.modifiedTime });
  const response = (status, body = '') => ({
    ok: status >= 200 && status < 300,
    status,
    async json() {
      return typeof body === 'string' ? JSON.parse(body) : structuredClone(body);
    },
    async text() {
      return typeof body === 'string' ? body : JSON.stringify(body);
    },
  });

  function parseMultipart(body, contentType) {
    const boundary = contentType.split('boundary=')[1];
    const parts = body
      .split(`--${boundary}`)
      .slice(1, -1)
      .map((p) => p.split('\r\n\r\n').slice(1).join('\r\n\r\n').replace(/\r\n$/, ''));
    return { metadata: JSON.parse(parts[0]), content: parts[1] };
  }

  async function written(f) {
    if (hooks.afterWrite) await hooks.afterWrite(f);
  }

  async function fetch(url, init = {}) {
    const u = new URL(url);
    const method = init.method ?? 'GET';
    const headers = init.headers ?? {};
    if (!headers.Authorization) return response(401, 'missing token');
    let m;

    if (u.pathname === '/drive/v3/files' && method === 'GET') {
      let list = [...files.values()];
      const q = u.searchParams.get('q');
      if (q) {
        const mm = q.match(/^name = '((?:[^'\\]|\\.)*)' and trashed = false$/);
        if (!mm) return response(400, `unsupported query: ${q}`);
        const name = mm[1].replace(/\\(.)/g, '$1');
        list = list.filter((f) => f.name === name);
      }
      return response(200, { files: list.map(meta) });
    }
    if (u.pathname === '/drive/v3/about') return response(200, { user: { emailAddress: 'test@example.com' } });

    if ((m = u.pathname.match(/^\/drive\/v3\/files\/([^/]+)$/))) {
      const f = files.get(decodeURIComponent(m[1]));
      if (!f) return response(404, 'not found');
      if (method === 'DELETE') {
        files.delete(f.id);
        return response(204);
      }
      if (u.searchParams.get('alt') === 'media') return response(200, f.content);
    }

    if (u.pathname === '/upload/drive/v3/files' && method === 'POST') {
      const { metadata, content } = parseMultipart(init.body, headers['Content-Type']);
      const f = { id: `f${++nextId}`, name: metadata.name, content, modifiedTime: tick() };
      files.set(f.id, f);
      await written(f);
      return response(200, meta(f));
    }
    if ((m = u.pathname.match(/^\/upload\/drive\/v3\/files\/([^/]+)$/)) && method === 'PATCH') {
      const f = files.get(decodeURIComponent(m[1]));
      if (!f) return response(404, 'not found');
      f.content = init.body;
      f.modifiedTime = tick();
      await written(f);
      return response(200, meta(f));
    }
    return response(400, `fake Drive: unhandled ${method} ${u.pathname}`);
  }

  // ---- test helpers (bypass fetch; don't trigger hooks) ----
  const byName = (name) => [...files.values()].find((f) => f.name === name) ?? null;
  return {
    fetch,
    hooks,
    files,
    read(name) {
      const f = byName(name);
      return f ? JSON.parse(f.content) : null;
    },
    write(name, data) {
      const content = JSON.stringify(data);
      const f = byName(name);
      if (f) {
        f.content = content;
        f.modifiedTime = tick();
        return f;
      }
      const created = { id: `f${++nextId}`, name, content, modifiedTime: tick() };
      files.set(created.id, created);
      return created;
    },
    names: () => [...files.values()].map((f) => f.name).sort(),
  };
}
