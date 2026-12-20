// ==================== CAMADA DE API (FASTAPI + AUTH BEARER + FALLBACK LOCAL) ====================
const SolutecAPI = {
  online: false,
  syncStatus: 'idle', // 'idle' | 'saving' | 'saved' | 'error' | 'offline'
  _saveChain: Promise.resolve(),
  onStatusChange: null,

  getToken() {
    try { return sessionStorage.getItem(TOKEN_KEY) || ''; } catch (e) { return ''; }
  },

  setToken(token) {
    try {
      if (token) sessionStorage.setItem(TOKEN_KEY, token);
      else sessionStorage.removeItem(TOKEN_KEY);
    } catch (e) {}
  },

  _setSync(status) {
    this.syncStatus = status;
    if (typeof this.onStatusChange === 'function') this.onStatusChange(status);
  },

  _authHeaders(extra = {}) {
    const t = this.getToken();
    return t ? { ...extra, Authorization: 'Bearer ' + t } : { ...extra };
  },

  async checkOnline() {
    if (location.protocol === 'file:') {
      this.online = false;
      this._setSync('offline');
      return false;
    }
    try {
      const r = await fetch('/api/health', { cache: 'no-store' });
      this.online = r.ok;
      this._setSync(this.online ? 'saved' : 'offline');
      return this.online;
    } catch (e) {
      this.online = false;
      this._setSync('offline');
      return false;
    }
  },

  async fetchPublicState() {
    if (!this.online) return null;
    try {
      const r = await fetch('/api/public/state', { cache: 'no-store' });
      if (!r.ok) return null;
      return await r.json();
    } catch (e) {
      return null;
    }
  },

  async fetchPrivateState() {
    if (!this.online || !this.getToken()) return null;
    try {
      const r = await fetch('/api/state', {
        cache: 'no-store',
        headers: this._authHeaders()
      });
      if (r.status === 401) {
        this.setToken('');
        return null;
      }
      if (!r.ok) return null;
      return await r.json();
    } catch (e) {
      return null;
    }
  },

  async fetchMe() {
    if (!this.online || !this.getToken()) return null;
    try {
      const r = await fetch('/api/me', {
        cache: 'no-store',
        headers: this._authHeaders()
      });
      if (!r.ok) {
        if (r.status === 401) this.setToken('');
        return null;
      }
      const data = await r.json();
      return data.user || null;
    } catch (e) {
      return null;
    }
  },

  async login(u, p) {
    if (!this.online) return { ok: false, offline: true };
    try {
      const r = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ u, p })
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        return { ok: false, error: data.detail || 'Usuário ou senha incorretos.' };
      }
      this.setToken(data.token || '');
      return { ok: true, user: data.user };
    } catch (e) {
      return { ok: false, error: 'Erro de conexão com o servidor.' };
    }
  },

  logout() {
    this.setToken('');
  },

  saveState(payload) {
    if (!this.online || !this.getToken()) return Promise.resolve(false);
    const snapshot = JSON.stringify(payload);
    this._setSync('saving');

    this._saveChain = this._saveChain.then(async () => {
      try {
        const r = await fetch('/api/state', {
          method: 'PUT',
          headers: this._authHeaders({ 'Content-Type': 'application/json' }),
          body: snapshot
        });
        if (r.status === 401) {
          this.setToken('');
          this._setSync('error');
          return false;
        }
        if (!r.ok) {
          this._setSync('error');
          return false;
        }
        this._setSync('saved');
        return true;
      } catch (e) {
        this._setSync('error');
        return false;
      }
    });
    return this._saveChain;
  },

  async submitPublicSolicitacao(sol) {
    if (!this.online) return { ok: false, offline: true };
    try {
      const r = await fetch('/api/public/solicitacoes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sol)
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) return { ok: false, error: data.detail || 'Não foi possível enviar a solicitação.' };
      return { ok: true, solicitacao: data.solicitacao };
    } catch (e) {
      return { ok: false, error: 'Erro de rede ao enviar solicitação.' };
    }
  },

  async uploadImage(file, isPublic = false) {
    if (!this.online) return null;
    if (!isPublic && !this.getToken()) return null;
    try {
      const fd = new FormData();
      fd.append('file', file);
      const endpoint = isPublic ? '/api/public/upload' : '/api/upload';
      const r = await fetch(endpoint, {
        method: 'POST',
        headers: isPublic ? {} : this._authHeaders(),
        body: fd
      });
      if (!r.ok) return null;
      const data = await r.json();
      return data.url || null;
    } catch (e) {
      return null;
    }
  },

  async resetState() {
    if (!this.online || !this.getToken()) return null;
    try {
      const r = await fetch('/api/reset', {
        method: 'POST',
        headers: this._authHeaders()
      });
      if (!r.ok) return null;
      const data = await r.json();
      return data.state || null;
    } catch (e) {
      return null;
    }
  },

  async downloadBackup() {
    if (!this.online || !this.getToken()) return null;
    try {
      const r = await fetch('/api/backup', {
        headers: this._authHeaders()
      });
      if (!r.ok) return null;
      return await r.text();
    } catch (e) {
      return null;
    }
  }
};
