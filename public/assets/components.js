// ================================================================
// SnapID — Shared UI Components (Navbar, Auth Modal, Toasts, Delete)
// ================================================================

window.SnapID = window.SnapID || {};

(function (S) {
    // ---- Toast Notifications ----
    function ensureToastContainer() {
        let el = document.getElementById('snap-toast-container');
        if (!el) {
            el = document.createElement('div');
            el.id = 'snap-toast-container';
            el.className = 'toast-container';
            document.body.appendChild(el);
        }
        return el;
    }

    S.toast = function (message, type = 'info', duration = 3800) {
        const container = ensureToastContainer();
        const icons = { success: '✓', error: '✕', warning: '⚠', info: 'ℹ' };
        const toast = document.createElement('div');
        toast.className = `toast ${type}`;
        toast.innerHTML = `<strong>${icons[type] || 'ℹ'}</strong><span>${S.escapeHtml(message)}</span>`;
        container.appendChild(toast);
        setTimeout(() => {
            toast.style.opacity = '0';
            toast.style.transition = 'opacity 0.2s ease';
            setTimeout(() => toast.remove(), 220);
        }, duration);
    };

    S.copyText = async function (text, label = 'Copiado!') {
        try {
            await navigator.clipboard.writeText(text);
            S.toast(label, 'success', 2200);
        } catch {
            const ta = document.createElement('textarea');
            ta.value = text;
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            ta.remove();
            S.toast(label, 'success', 2200);
        }
    };

    // ---- Status Pill Helper ----
    S.getStateBadgeHtml = function (accountState) {
        if (!accountState) return '';
        const st = accountState.state;
        const d = accountState.days_remaining;
        if (st === 'trial') {
            return `<span class="badge badge-cyan"><span class="status-dot dot-cyan"></span>Trial · ${d}d</span>`;
        }
        if (st === 'active') {
            return `<span class="badge badge-success"><span class="status-dot dot-success"></span>${S.escapeHtml(accountState.plan_name || 'Ativo')}</span>`;
        }
        if (st === 'grace_readonly') {
            return `<span class="badge badge-warning"><span class="status-dot dot-warning"></span>Somente Leitura · ${d}d</span>`;
        }
        if (st === 'paywall_locked') {
            return `<span class="badge badge-danger"><span class="status-dot dot-danger"></span>Bloqueado</span>`;
        }
        return `<span class="badge badge-neutral">Sem plano</span>`;
    };

    // ---- Shared Sticky Navbar ----
    S.renderNavbar = function (activePage) {
        const host = document.getElementById('snap-navbar');
        if (!host) return;

        function paint() {
            const acc = S.state.account;
            const isAdmin = acc && acc.is_admin;
            const links = [
                { id: 'home', href: '/', label: 'Início' },
                { id: 'pricing', href: '/pricing', label: 'Planos' },
                { id: 'dashboard', href: '/dashboard', label: 'Painel' },
                { id: 'docs', href: '/docs', label: 'Documentação' },
            ];
            if (isAdmin) {
                links.push({ id: 'admin', href: '/admin', label: 'Admin' });
            }

            const linksHtml = links
                .map(l => `<a href="${l.href}" class="snap-nav-link ${activePage === l.id ? 'active' : ''}">${l.label}</a>`)
                .join('');

            let rightHtml = '';
            if (acc) {
                const badge = S.getStateBadgeHtml(acc.account_state);
                const unread = Number(acc.unread_messages_count || 0);
                const bellBadge = unread > 0
                    ? `<span style="position:absolute;top:-4px;right:-4px;min-width:18px;height:18px;padding:0 5px;border-radius:999px;background:var(--danger);color:#fff;font-size:0.7rem;font-weight:700;display:inline-flex;align-items:center;justify-content:center;">${unread > 9 ? '9+' : unread}</span>`
                    : '';
                rightHtml = `
                    <a href="/dashboard#messages" class="btn btn-ghost btn-sm" style="position:relative;padding:6px 10px;" title="${unread > 0 ? unread + ' mensagem(ns) não lida(s)' : 'Mensagens'}">
                        🔔${bellBadge}
                    </a>
                    <a href="/dashboard" class="snap-user-pill" title="Ir para o Painel">
                        ${badge}
                        <span>${S.escapeHtml(acc.name || acc.email.split('@')[0])}</span>
                    </a>
                    <button class="btn btn-ghost btn-sm" id="nav-logout-btn" title="Sair da conta">Sair</button>
                `;
            } else {
                rightHtml = `
                    <button class="btn btn-ghost btn-sm" id="nav-login-btn">Entrar</button>
                    <button class="btn btn-primary btn-sm" id="nav-signup-btn">Testar Grátis</button>
                `;
            }

            host.innerHTML = `
                <nav class="snap-nav">
                    <div class="snap-nav-inner">
                        <a href="/" class="snap-brand">
                            <span class="snap-brand-mark">S</span>
                            <span>SnapID</span>
                        </a>
                        <div class="snap-nav-links" id="snap-nav-links">${linksHtml}</div>
                        <div class="snap-nav-actions">
                            ${rightHtml}
                            <button class="snap-mobile-toggle" id="snap-mobile-toggle" aria-label="Menu">☰</button>
                        </div>
                    </div>
                </nav>
            `;

            const toggle = document.getElementById('snap-mobile-toggle');
            if (toggle) {
                toggle.onclick = () => {
                    document.getElementById('snap-nav-links')?.classList.toggle('open');
                };
            }
            const loginBtn = document.getElementById('nav-login-btn');
            if (loginBtn) loginBtn.onclick = () => S.openAuthModal('login');
            const signupBtn = document.getElementById('nav-signup-btn');
            if (signupBtn) signupBtn.onclick = () => S.openAuthModal('register');
            const logoutBtn = document.getElementById('nav-logout-btn');
            if (logoutBtn) {
                logoutBtn.onclick = () => {
                    S.logout();
                    S.toast('Você saiu da sua conta.', 'info');
                };
            }
        }

        S.onAuthChange(paint);
        paint();
    };

    // ---- Shared Footer ----
    S.renderFooter = function () {
        const host = document.getElementById('snap-footer');
        if (!host) return;
        host.innerHTML = `
            <footer class="snap-footer">
                <div class="container snap-footer-inner">
                    <div>
                        <strong style="color:var(--text-primary);">SnapID</strong> · API de Armazenamento de Arquivos em Nuvem · &copy; ${new Date().getFullYear()}
                    </div>
                    <div class="snap-footer-links">
                        <a href="/pricing">Planos</a>
                        <a href="/docs">Documentação</a>
                        <a href="/dashboard">Painel</a>
                        <a href="#" id="footer-terms-link">Termos de Uso</a>
                        <a href="#" id="footer-privacy-link">Privacidade</a>
                    </div>
                </div>
            </footer>
        `;
        const terms = document.getElementById('footer-terms-link');
        const priv = document.getElementById('footer-privacy-link');
        if (terms) terms.onclick = (e) => { e.preventDefault(); if (window.openLegalModal) window.openLegalModal('terms'); };
        if (priv) priv.onclick = (e) => { e.preventDefault(); if (window.openLegalModal) window.openLegalModal('privacy'); };
    };

    // ---- Unified Auth Modal (Register with 30d Trial / Login with API Key / Recover) ----
    let authModalCallback = null;

    function ensureAuthModal() {
        let modal = document.getElementById('snap-auth-modal');
        if (modal) return modal;

        modal = document.createElement('div');
        modal.id = 'snap-auth-modal';
        modal.className = 'modal-backdrop';
        modal.innerHTML = `
            <div class="modal-panel">
                <button class="modal-close" id="auth-modal-close">&times;</button>
                <div style="margin-bottom:18px;">
                    <span class="badge badge-success mb-1">30 dias grátis · 2 GB · Sem cartão</span>
                    <h2 style="font-size:1.35rem;font-weight:800;margin-top:6px;" id="auth-modal-title">Criar conta grátis</h2>
                    <p class="text-secondary" style="font-size:0.86rem;" id="auth-modal-sub">Receba sua API Key na hora e comece a enviar arquivos em segundos.</p>
                </div>

                <div class="tabs" style="margin-bottom:18px;">
                    <button class="tab-btn active" data-auth-tab="register">Criar Conta Grátis</button>
                    <button class="tab-btn" data-auth-tab="login">Entrar com API Key</button>
                    <button class="tab-btn" data-auth-tab="recover">Recuperar Chave</button>
                </div>

                <!-- Register Panel -->
                <form id="auth-form-register">
                    <div class="form-group">
                        <label class="form-label">Nome completo</label>
                        <input class="form-input" id="auth-reg-name" required placeholder="Ex: Maria Silva">
                    </div>
                    <div class="form-group">
                        <label class="form-label">E-mail profissional</label>
                        <input class="form-input" id="auth-reg-email" type="email" required placeholder="voce@empresa.com">
                    </div>
                    <div class="form-group">
                        <label class="form-label">WhatsApp</label>
                        <input class="form-input" id="auth-reg-whatsapp" required placeholder="(11) 99999-9999">
                    </div>
                    <div id="auth-reg-error" class="text-danger mb-2 hidden" style="font-size:0.84rem;"></div>
                    <button type="submit" class="btn btn-primary btn-block btn-lg" id="auth-reg-submit">
                        Criar Conta e Ativar 30 Dias Grátis
                    </button>
                    <p class="form-hint text-center mt-2">Após 30 dias, você escolhe contratar um plano ou continuar por +30 dias em modo somente leitura para baixar seus dados.</p>
                </form>

                <!-- Login Panel -->
                <form id="auth-form-login" class="hidden">
                    <div class="form-group">
                        <label class="form-label">Sua Chave de API (API Key)</label>
                        <input class="form-input mono" id="auth-login-key" required placeholder="sk_...">
                    </div>
                    <div id="auth-login-error" class="text-danger mb-2 hidden" style="font-size:0.84rem;"></div>
                    <button type="submit" class="btn btn-primary btn-block btn-lg" id="auth-login-submit">
                        Entrar no SnapID
                    </button>
                </form>

                <!-- Recover Panel -->
                <form id="auth-form-recover" class="hidden">
                    <div class="form-group">
                        <label class="form-label">E-mail cadastrado</label>
                        <input class="form-input" id="auth-rec-email" type="email" required placeholder="voce@empresa.com">
                    </div>
                    <div id="auth-rec-msg" class="mb-2 hidden" style="font-size:0.84rem;"></div>
                    <button type="submit" class="btn btn-secondary btn-block btn-lg" id="auth-rec-submit">
                        Reenviar API Key por E-mail
                    </button>
                </form>
            </div>
        `;
        document.body.appendChild(modal);

        document.getElementById('auth-modal-close').onclick = () => modal.classList.remove('open');
        modal.onclick = (e) => { if (e.target === modal) modal.classList.remove('open'); };

        const phoneInput = document.getElementById('auth-reg-whatsapp');
        phoneInput.addEventListener('input', () => {
            phoneInput.value = S.maskPhone(phoneInput.value);
        });

        modal.querySelectorAll('[data-auth-tab]').forEach(btn => {
            btn.onclick = () => switchAuthTab(btn.dataset.authTab);
        });

        // Register Submit
        document.getElementById('auth-form-register').onsubmit = async (e) => {
            e.preventDefault();
            const errEl = document.getElementById('auth-reg-error');
            const submitBtn = document.getElementById('auth-reg-submit');
            errEl.classList.add('hidden');
            submitBtn.disabled = true;
            submitBtn.innerHTML = '<span class="spinner"></span> Criando conta...';

            try {
                const res = await S.apiFetch('/api/register', {
                    method: 'POST',
                    apiKey: '',
                    body: JSON.stringify({
                        name: document.getElementById('auth-reg-name').value.trim(),
                        email: document.getElementById('auth-reg-email').value.trim(),
                        whatsapp: document.getElementById('auth-reg-whatsapp').value.trim(),
                    }),
                });
                if (!res.ok || !res.data.success) {
                    errEl.textContent = res.data?.error || 'Não foi possível criar a conta.';
                    errEl.classList.remove('hidden');
                    return;
                }
                S.setApiKey(res.data.data.api_key);
                await S.refreshAccount();
                modal.classList.remove('open');
                S.toast('Conta criada! Seus 30 dias grátis (2 GB) estão ativos.', 'success', 5000);
                if (authModalCallback) {
                    const cb = authModalCallback;
                    authModalCallback = null;
                    cb(S.state.account);
                } else if (window.location.pathname === '/' || window.location.pathname === '/index') {
                    window.location.href = '/dashboard';
                }
            } catch (err) {
                errEl.textContent = 'Erro de conexão. Tente novamente.';
                errEl.classList.remove('hidden');
            } finally {
                submitBtn.disabled = false;
                submitBtn.textContent = 'Criar Conta e Ativar 30 Dias Grátis';
            }
        };

        // Login Submit
        document.getElementById('auth-form-login').onsubmit = async (e) => {
            e.preventDefault();
            const errEl = document.getElementById('auth-login-error');
            const submitBtn = document.getElementById('auth-login-submit');
            const key = document.getElementById('auth-login-key').value.trim();
            errEl.classList.add('hidden');
            submitBtn.disabled = true;
            submitBtn.innerHTML = '<span class="spinner"></span> Validando...';

            try {
                const res = await S.apiFetch('/api/account/me', { apiKey: key });
                if (!res.ok || !res.data.success) {
                    errEl.textContent = res.data?.error || 'API Key inválida ou suspensa.';
                    errEl.classList.remove('hidden');
                    return;
                }
                S.setApiKey(key);
                await S.refreshAccount();
                modal.classList.remove('open');
                S.toast('Bem-vindo de volta!', 'success');
                if (authModalCallback) {
                    const cb = authModalCallback;
                    authModalCallback = null;
                    cb(S.state.account);
                }
            } catch {
                errEl.textContent = 'Erro de conexão.';
                errEl.classList.remove('hidden');
            } finally {
                submitBtn.disabled = false;
                submitBtn.textContent = 'Entrar no SnapID';
            }
        };

        // Recover Submit
        document.getElementById('auth-form-recover').onsubmit = async (e) => {
            e.preventDefault();
            const msgEl = document.getElementById('auth-rec-msg');
            const submitBtn = document.getElementById('auth-rec-submit');
            msgEl.classList.add('hidden');
            submitBtn.disabled = true;
            submitBtn.innerHTML = '<span class="spinner"></span> Enviando...';

            try {
                const res = await S.apiFetch('/api/recover', {
                    method: 'POST',
                    apiKey: '',
                    body: JSON.stringify({ email: document.getElementById('auth-rec-email').value.trim() }),
                });
                msgEl.className = res.ok ? 'text-accent mb-2' : 'text-danger mb-2';
                msgEl.textContent = res.data?.message || res.data?.error || 'Verifique seu e-mail.';
            } catch {
                msgEl.className = 'text-danger mb-2';
                msgEl.textContent = 'Erro ao enviar solicitação.';
            } finally {
                submitBtn.disabled = false;
                submitBtn.textContent = 'Reenviar API Key por E-mail';
            }
        };

        return modal;
    }

    function switchAuthTab(tab) {
        const modal = ensureAuthModal();
        modal.querySelectorAll('[data-auth-tab]').forEach(b => {
            b.classList.toggle('active', b.dataset.authTab === tab);
        });
        document.getElementById('auth-form-register').classList.toggle('hidden', tab !== 'register');
        document.getElementById('auth-form-login').classList.toggle('hidden', tab !== 'login');
        document.getElementById('auth-form-recover').classList.toggle('hidden', tab !== 'recover');

        const titles = {
            register: ['Criar conta grátis', 'Receba sua API Key na hora e ganhe 30 dias grátis com 2 GB.'],
            login: ['Entrar no SnapID', 'Informe sua Chave de API (sk_...) para acessar seu painel.'],
            recover: ['Recuperar Chave de API', 'Enviaremos sua chave novamente para o e-mail cadastrado.'],
        };
        document.getElementById('auth-modal-title').textContent = titles[tab][0];
        document.getElementById('auth-modal-sub').textContent = titles[tab][1];
    }

    S.openAuthModal = function (tab = 'register', onSuccess = null) {
        authModalCallback = onSuccess;
        const modal = ensureAuthModal();
        switchAuthTab(tab);
        modal.classList.add('open');
    };

    // ---- Self-Service Delete Account Modal ----
    S.openDeleteAccountModal = function () {
        let modal = document.getElementById('snap-delete-account-modal');
        if (!modal) {
            modal = document.createElement('div');
            modal.id = 'snap-delete-account-modal';
            modal.className = 'modal-backdrop';
            modal.innerHTML = `
                <div class="modal-panel">
                    <button class="modal-close" id="del-acc-close">&times;</button>
                    <span class="badge badge-danger mb-1">Ação irreversível</span>
                    <h2 style="font-size:1.3rem;font-weight:800;margin-top:6px;">Excluir minha conta</h2>
                    <p class="text-secondary mt-1" style="font-size:0.88rem;">
                        Todos os seus arquivos armazenados, álbuns, chaves de API e histórico serão <strong>removidos permanentemente</strong>. Recomendamos baixar seu backup (.ZIP) antes de continuar.
                    </p>
                    <div class="form-group mt-3">
                        <label class="form-label">Digite <strong style="color:var(--danger);">EXCLUIR</strong> para confirmar:</label>
                        <input class="form-input mono" id="del-acc-confirm-input" placeholder="EXCLUIR" autocomplete="off">
                    </div>
                    <div id="del-acc-error" class="text-danger mb-2 hidden" style="font-size:0.84rem;"></div>
                    <div class="flex gap-2 justify-between mt-2">
                        <button class="btn btn-secondary" id="del-acc-cancel">Cancelar</button>
                        <button class="btn btn-danger" id="del-acc-submit" disabled>Excluir Permanentemente</button>
                    </div>
                </div>
            `;
            document.body.appendChild(modal);

            const input = document.getElementById('del-acc-confirm-input');
            const submit = document.getElementById('del-acc-submit');
            const errEl = document.getElementById('del-acc-error');

            input.addEventListener('input', () => {
                submit.disabled = input.value.trim() !== 'EXCLUIR';
            });

            document.getElementById('del-acc-close').onclick = () => modal.classList.remove('open');
            document.getElementById('del-acc-cancel').onclick = () => modal.classList.remove('open');
            modal.onclick = (e) => { if (e.target === modal) modal.classList.remove('open'); };

            submit.onclick = async () => {
                errEl.classList.add('hidden');
                submit.disabled = true;
                submit.innerHTML = '<span class="spinner"></span> Excluindo...';
                try {
                    const res = await S.apiFetch('/api/account', {
                        method: 'DELETE',
                        body: JSON.stringify({ confirm: 'EXCLUIR' }),
                    });
                    if (!res.ok || !res.data.success) {
                        errEl.textContent = res.data?.error || 'Falha ao excluir conta.';
                        errEl.classList.remove('hidden');
                        submit.disabled = false;
                        submit.textContent = 'Excluir Permanentemente';
                        return;
                    }
                    modal.classList.remove('open');
                    S.logout();
                    S.toast('Conta e arquivos excluídos permanentemente.', 'info', 5000);
                    setTimeout(() => { window.location.href = '/'; }, 1200);
                } catch {
                    errEl.textContent = 'Erro de conexão.';
                    errEl.classList.remove('hidden');
                    submit.disabled = false;
                    submit.textContent = 'Excluir Permanentemente';
                }
            };
        }

        document.getElementById('del-acc-confirm-input').value = '';
        document.getElementById('del-acc-submit').disabled = true;
        document.getElementById('del-acc-error').classList.add('hidden');
        modal.classList.add('open');
    };
})(window.SnapID);
