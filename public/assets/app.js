// ================================================================
// SnapID — Core Client SDK, Auth Session & Utilities
// ================================================================

window.SnapID = window.SnapID || {};

(function (S) {
    const STORAGE_KEY = 'snapid_key';

    S.state = {
        apiKey: localStorage.getItem(STORAGE_KEY) || '',
        account: null,
        loaded: false,
    };

    const listeners = [];

    S.onAuthChange = function (fn) {
        listeners.push(fn);
    };

    function notifyAuth() {
        for (const fn of listeners) {
            try { fn(S.state); } catch (e) { console.error(e); }
        }
    }

    S.getApiKey = function () {
        return S.state.apiKey || localStorage.getItem(STORAGE_KEY) || '';
    };

    S.setApiKey = function (key) {
        const clean = (key || '').trim();
        S.state.apiKey = clean;
        if (clean) {
            localStorage.setItem(STORAGE_KEY, clean);
        } else {
            localStorage.removeItem(STORAGE_KEY);
            S.state.account = null;
        }
    };

    S.logout = function (redirect = null) {
        S.setApiKey('');
        S.state.account = null;
        S.state.loaded = true;
        notifyAuth();
        if (redirect) {
            window.location.href = redirect;
        }
    };

    /**
     * Authenticated JSON fetch using X-API-Key header
     */
    S.apiFetch = async function (url, options = {}) {
        const headers = Object.assign({}, options.headers || {});
        const key = options.apiKey !== undefined ? options.apiKey : S.getApiKey();
        if (key && !headers['X-API-Key']) {
            headers['X-API-Key'] = key;
        }
        if (options.body && !(options.body instanceof FormData) && !headers['Content-Type']) {
            headers['Content-Type'] = 'application/json';
        }

        const res = await fetch(url, Object.assign({}, options, { headers }));
        let json = null;
        const ct = res.headers.get('content-type') || '';
        if (ct.includes('application/json')) {
            json = await res.json();
        } else {
            const text = await res.text();
            json = { success: res.ok, raw: text };
        }
        return { ok: res.ok, status: res.status, data: json };
    };

    /**
     * Fetch /api/account/me and hydrate session state
     */
    S.refreshAccount = async function () {
        const key = S.getApiKey();
        if (!key) {
            S.state.account = null;
            S.state.loaded = true;
            notifyAuth();
            return null;
        }
        try {
            const res = await S.apiFetch('/api/account/me');
            if (res.ok && res.data && res.data.success) {
                S.state.account = res.data.data;
                S.state.loaded = true;
                notifyAuth();
                return S.state.account;
            }
            if (res.status === 401) {
                S.setApiKey('');
            }
        } catch (err) {
            console.error('refreshAccount error:', err);
        }
        S.state.account = null;
        S.state.loaded = true;
        notifyAuth();
        return null;
    };

    /**
     * Authenticated ZIP download using X-API-Key header (avoids leaking key in URL)
     */
    S.downloadAllZip = async function (btnEl) {
        const key = S.getApiKey();
        if (!key) {
            S.toast('Faça login para baixar seus arquivos.', 'warning');
            return;
        }
        const origHtml = btnEl ? btnEl.innerHTML : '';
        if (btnEl) {
            btnEl.disabled = true;
            btnEl.innerHTML = '<span class="spinner"></span> Gerando ZIP...';
        }
        try {
            const res = await fetch('/api/files/download-all', {
                headers: { 'X-API-Key': key },
            });
            if (!res.ok) {
                let errMsg = 'Não foi possível gerar o arquivo ZIP.';
                try {
                    const j = await res.json();
                    if (j.error) errMsg = j.error;
                } catch { /* ignore */ }
                S.toast(errMsg, 'error');
                return;
            }
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            const dateStr = new Date().toISOString().slice(0, 10);
            a.href = url;
            a.download = `snapid-backup-${dateStr}.zip`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 5000);
            S.toast('Download do backup (.ZIP) iniciado!', 'success');
        } catch (err) {
            S.toast('Erro ao baixar arquivos: ' + err.message, 'error');
        } finally {
            if (btnEl) {
                btnEl.disabled = false;
                btnEl.innerHTML = origHtml;
            }
        }
    };

    // ---- Formatting Helpers ----
    S.formatBytes = function (bytes) {
        if (!bytes || bytes === 0) return '0 B';
        const units = ['B', 'KB', 'MB', 'GB', 'TB'];
        const i = Math.floor(Math.log(bytes) / Math.log(1024));
        return parseFloat((bytes / Math.pow(1024, i)).toFixed(2)) + ' ' + units[i];
    };

    S.formatBRL = function (value) {
        return Number(value || 0).toLocaleString('pt-BR', {
            style: 'currency',
            currency: 'BRL',
        });
    };

    S.formatDateBR = function (dateStr) {
        if (!dateStr) return '—';
        try {
            return new Date(dateStr).toLocaleDateString('pt-BR', {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
            });
        } catch {
            return '—';
        }
    };

    S.escapeHtml = function (str) {
        return String(str ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    };

    S.maskKey = function (key) {
        if (!key) return '';
        if (key.length <= 12) return key;
        return key.slice(0, 7) + '••••••••••••••••' + key.slice(-4);
    };

    // ---- Input Masks & ViaCEP ----
    S.maskCpfCnpj = function (val) {
        const d = String(val || '').replace(/\D/g, '').slice(0, 14);
        if (d.length <= 11) {
            return d
                .replace(/(\d{3})(\d)/, '$1.$2')
                .replace(/(\d{3})(\d)/, '$1.$2')
                .replace(/(\d{3})(\d{1,2})$/, '$1-$2');
        }
        return d
            .replace(/^(\d{2})(\d)/, '$1.$2')
            .replace(/^(\d{2})\.(\d{3})(\d)/, '$1.$2.$3')
            .replace(/\.(\d{3})(\d)/, '.$1/$2')
            .replace(/(\d{4})(\d{1,2})$/, '$1-$2');
    };

    S.isValidCpfCnpj = function (val) {
        const d = String(val || '').replace(/\D/g, '');
        if (d.length === 11) {
            if (/^(\d)\1{10}$/.test(d)) return false;
            let sum = 0;
            for (let i = 0; i < 9; i++) sum += parseInt(d[i], 10) * (10 - i);
            let rev = 11 - (sum % 11);
            if (rev >= 10) rev = 0;
            if (rev !== parseInt(d[9], 10)) return false;
            sum = 0;
            for (let i = 0; i < 10; i++) sum += parseInt(d[i], 10) * (11 - i);
            rev = 11 - (sum % 11);
            if (rev >= 10) rev = 0;
            return rev === parseInt(d[10], 10);
        }
        if (d.length === 14) {
            if (/^(\d)\1{13}$/.test(d)) return false;
            const calc = (w) => {
                let s = 0;
                for (let i = 0; i < w.length; i++) s += parseInt(d[i], 10) * w[i];
                const m = s % 11;
                return m < 2 ? 0 : 11 - m;
            };
            const d1 = calc([5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
            const d2 = calc([6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2]);
            return d1 === parseInt(d[12], 10) && d2 === parseInt(d[13], 10);
        }
        return false;
    };

    S.maskCep = function (val) {
        const d = String(val || '').replace(/\D/g, '').slice(0, 8);
        return d.replace(/^(\d{5})(\d)/, '$1-$2');
    };

    S.maskPhone = function (val) {
        const d = String(val || '').replace(/\D/g, '').slice(0, 11);
        if (d.length <= 10) {
            return d.replace(/^(\d{2})(\d)/, '($1) $2').replace(/(\d{4})(\d)/, '$1-$2');
        }
        return d.replace(/^(\d{2})(\d)/, '($1) $2').replace(/(\d{5})(\d)/, '$1-$2');
    };

    S.lookupViaCEP = async function (cep) {
        const clean = String(cep || '').replace(/\D/g, '');
        if (clean.length !== 8) return null;
        try {
            const res = await fetch(`https://viacep.com.br/ws/${clean}/json/`);
            if (!res.ok) return null;
            const data = await res.json();
            if (data.erro) return null;
            return {
                street_name: data.logradouro || '',
                neighborhood: data.bairro || '',
                city: data.localidade || '',
                federal_unit: data.uf || '',
            };
        } catch {
            return null;
        }
    };
})(window.SnapID);
