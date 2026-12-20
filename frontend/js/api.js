// ==================== CAMADA DE API (FASTAPI + AUTH BEARER + FALLBACK LOCAL) ====================
const SolutecAPI = {
  online: false,
  syncStatus: 'idle', // 'idle' | 'saving' | 'saved' | 'error' | 'offline'
  serverInfo: null,
  lastLoadedAt: '',
  lastUploadError: '',
  _saveChain: Promise.resolve(),
  onStatusChange: null,
  onPreservedSols: null,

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
      this.serverInfo = null;
      this._setSync('offline');
      return false;
    }
    try {
      const r = await fetch('/api/health', { cache: 'no-store' });
      this.online = r.ok;
      if (r.ok) {
        this.serverInfo = await r.json().catch(() => null);
      } else {
        this.serverInfo = null;
      }
      this._setSync(this.online ? 'saved' : 'offline');
      return this.online;
    } catch (e) {
      this.online = false;
      this.serverInfo = null;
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
      const data = await r.json();
      const hdrTime = r.headers.get('X-State-Updated-At') || '';
      this.lastLoadedAt = data._updatedAt || hdrTime || this.lastLoadedAt;
      delete data._updatedAt;
      return data;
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

  async changePassword(currentPassword, newPassword) {
    if (!this.online || !this.getToken()) {
      return { ok: false, error: 'Disponível apenas conectado ao servidor.' };
    }
    try {
      const r = await fetch('/api/change-password', {
        method: 'POST',
        headers: this._authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ currentPassword, newPassword })
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) return { ok: false, error: data.detail || 'Não foi possível alterar a senha.' };
      return { ok: true };
    } catch (e) {
      return { ok: false, error: 'Erro de conexão com o servidor.' };
    }
  },

  logout() {
    this.setToken('');
    this.lastLoadedAt = '';
  },

  saveState(payload) {
    if (!this.online || !this.getToken()) return Promise.resolve(false);
    const snapshot = JSON.stringify(payload);
    this._setSync('saving');

    this._saveChain = this._saveChain.then(async () => {
      try {
        const extraHeaders = { 'Content-Type': 'application/json' };
        if (this.lastLoadedAt) extraHeaders['X-State-Loaded-At'] = this.lastLoadedAt;

        const r = await fetch('/api/state', {
          method: 'PUT',
          headers: this._authHeaders(extraHeaders),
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
        const resData = await r.json().catch(() => ({}));
        if (resData.updated_at) this.lastLoadedAt = resData.updated_at;
        if (
          Array.isArray(resData.preserved_sols) &&
          resData.preserved_sols.length > 0 &&
          typeof this.onPreservedSols === 'function'
        ) {
          this.onPreservedSols(resData.preserved_sols);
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
    this.lastUploadError = '';
    if (!this.online) return null;
    if (!isPublic && !this.getToken()) return null;
    try {
      const fd = new FormData();
      fd.append('file', file, file.name || 'imagem.jpg');
      const endpoint = isPublic ? '/api/public/upload' : '/api/upload';
      const r = await fetch(endpoint, {
        method: 'POST',
        headers: isPublic ? {} : this._authHeaders(),
        body: fd
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) {
        this.lastUploadError = data.detail || 'Falha ao enviar imagem.';
        return null;
      }
      return data.url || null;
    } catch (e) {
      this.lastUploadError = 'Erro de rede ao enviar imagem.';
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
      if (data.state && data.state._updatedAt) {
        this.lastLoadedAt = data.state._updatedAt;
        delete data.state._updatedAt;
      }
      return data.state || null;
    } catch (e) {
      return null;
    }
  },

  async restoreBackup(parsed) {
    if (!this.online || !this.getToken()) return { ok: false, error: 'Offline' };
    try {
      const r = await fetch('/api/restore', {
        method: 'POST',
        headers: this._authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(parsed)
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) return { ok: false, error: data.detail || 'Falha ao restaurar backup.' };
      if (data.state && data.state._updatedAt) {
        this.lastLoadedAt = data.state._updatedAt;
        delete data.state._updatedAt;
      }
      return { ok: true, state: data.state };
    } catch (e) {
      return { ok: false, error: 'Erro de rede ao restaurar backup.' };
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
