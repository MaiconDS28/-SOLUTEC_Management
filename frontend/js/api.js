// ==================== CAMADA DE API (FASTAPI + FALLBACK LOCAL) ====================
const SolutecAPI = {
  online: false,

  async init() {
    if (location.protocol === 'file:') {
      this.online = false;
      return null;
    }
    try {
      const r = await fetch('/api/state', { cache: 'no-store' });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const data = await r.json();
      this.online = true;
      return data;
    } catch (e) {
      this.online = false;
      return null;
    }
  },

  async saveState(payload) {
    if (!this.online) return false;
    try {
      const r = await fetch('/api/state', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      return r.ok;
    } catch (e) {
      return false;
    }
  },

  async uploadImage(file) {
    if (!this.online) return null;
    try {
      const fd = new FormData();
      fd.append('file', file);
      const r = await fetch('/api/upload', { method: 'POST', body: fd });
      if (!r.ok) return null;
      const data = await r.json();
      return data.url || null;
    } catch (e) {
      return null;
    }
  },

  async resetState() {
    if (!this.online) return null;
    try {
      const r = await fetch('/api/reset', { method: 'POST' });
      if (!r.ok) return null;
      const data = await r.json();
      return data.state || null;
    } catch (e) {
      return null;
    }
  }
};
