/**
 * SnapID v2 - Script do Modal de Documentos Legais
 * Política de Privacidade & Termos de Uso
 */

(function () {
    // Conteúdo HTML estruturado dos documentos legais
    const legalModalHTML = `
    <div class="snapid-legal-overlay" id="snapidLegalOverlay" role="dialog" aria-modal="true">
        <div class="snapid-legal-modal">
            <div class="snapid-legal-header">
                <div class="snapid-legal-tabs" role="tablist">
                    <button class="snapid-legal-tab" id="snapidTabTerms" role="tab" aria-selected="false" aria-controls="snapid-pane-terms">Termos de Uso</button>
                    <button class="snapid-legal-tab" id="snapidTabPrivacy" role="tab" aria-selected="false" aria-controls="snapid-pane-privacy">Política de Privacidade</button>
                </div>
                <button class="snapid-legal-close-btn" id="snapidLegalCloseTop" title="Fechar" aria-label="Fechar modal">&times;</button>
            </div>
            
            <div class="snapid-legal-body">
                <!-- Painel: Termos de Uso -->
                <div class="snapid-legal-pane" id="snapid-pane-terms" role="tabpanel" aria-labelledby="snapidTabTerms">
                    <h1>Termos de Uso e Condições de Serviço</h1>
                    <div class="snapid-doc-meta">Última atualização: 15 de Julho de 2026 | Versão 2.0</div>
                    
                    <p>Seja bem-vindo ao <strong>SnapID</strong>. Ao acessar a plataforma, utilizar nossa API ou contratar nossos serviços de armazenamento, você (doravante denominado "Cliente" ou "Desenvolvedor") concorda integralmente com estes Termos de Uso e Condições de Serviço. Caso não concorde com qualquer disposição aqui descrita, orientamos que interrompa imediatamente o uso do sistema.</p>
                    
                    <h2>1. Objeto e Natureza da Plataforma</h2>
                    <p>O SnapID é uma plataforma tecnológica que atua como <strong>motor de gestão de armazenamento e distribuição de arquivos</strong>. Nosso objetivo é fornecer infraestrutura de alta performance, APIs seguras e painéis administrativos para facilitar a hospedagem e o compartilhamento de arquivos de maneira lógica e otimizada na nuvem.</p>
                    
                    <h2>2. Responsabilidade Exclusiva do Cliente Desenvolvedor</h2>
                    <p>O SnapID atua estritamente no fornecimento de infraestrutura e serviços de API. Diante disso, aplicam-se as seguintes condições:</p>
                    <ul>
                        <li><strong>Obrigatoriedade Jurídica Autônoma:</strong> É dever exclusivo e indelegável do cliente desenvolvedor, ao utilizar o SnapID como armazenamento de back-end para seus próprios sistemas, elaborar e disponibilizar aos seus usuários finais seus próprios Termos de Uso e Política de Privacidade.</li>
                        <li><strong>Ausência de Relação Direta:</strong> O SnapID não possui nenhum vínculo comercial ou jurídico com os usuários finais das aplicações criadas pelo desenvolvedor contratante.</li>
                        <li><strong>Isenção de Responsabilidade sobre Conteúdo:</strong> O SnapID não monitora proativamente os arquivos enviados pelas chaves de API do cliente. O desenvolvedor é o único e total responsável legal pela legitimidade, direitos autorais e licenças dos arquivos armazenados e compartilhados através de sua conta.</li>
                    </ul>
                    
                    <div class="snapid-legal-alert snapid-warning">
                        <strong>IMPORTANTE:</strong> O SnapID não se responsabiliza perante os usuários finais do cliente desenvolvedor por perdas de dados, indisponibilidades das aplicações de terceiros ou tratamentos inadequados de dados efetuados pelo desenvolvedor.
                    </div>
                    
                    <h2>3. Ciclo de Faturamento, Cobrança e Inadimplência</h2>
                    <p>O acesso aos recursos expandidos da plataforma ocorre por meio de planos de assinatura recorrentes. A gestão financeira obedece às regras estritas listadas a seguir:</p>
                    <ol>
                        <li><strong>Suspensão Imediata por Atraso:</strong> A prestação dos serviços do SnapID será interrompida imediatamente caso ocorra atraso ou falha no pagamento das mensalidades contratadas. A suspensão bloqueia acessos ao painel, rotas de upload da API e downloads públicos de arquivos.</li>
                        <li><strong>Restabelecimento Instantâneo:</strong> O serviço será integralmente reestabelecido e desbloqueado de forma imediata após a compensação e comprovação de pagamento nos canais oficiais da plataforma.</li>
                        <li><strong>Exclusão Definitiva por Inadimplência:</strong> Caso o atraso de pagamento persista por um período contínuo superior a <strong>30 (trinta) dias corridos</strong>, a conta do cliente será automaticamente cancelada. Como consequência, <strong>todos os dados cadastrais e todos os arquivos hospedados nos servidores do SnapID serão excluídos em caráter permanente e irreversível</strong>, eximindo o SnapID de qualquer dever de guarda ou indenização.</li>
                    </ol>
                    
                    <h2>4. Cancelamento e Exclusão a Pedido</h2>
                    <p>O cliente desenvolvedor possui o direito de rescindir este contrato a qualquer momento. A pedido do cliente, a conta será desativada e a plataforma providenciará a exclusão de todas as informações cadastrais e de todos os arquivos de mídia associados à conta em até 24 horas, ressalvadas obrigações legais de guarda fiscal ou contábil.</p>
                    
                    <h2>5. Nível de Serviço (SLA) e Modificações</h2>
                    <p>Embora o SnapID adote a mais alta tecnologia disponível para assegurar uptime e estabilidade, a plataforma é fornecida "como está". Reservamo-nos o direito de modificar, atualizar ou descontinuar recursos da API para aprimoramento contínuo, notificando previamente os clientes em caso de alterações estruturais relevantes.</p>
                </div>
                
                <!-- Painel: Política de Privacidade -->
                <div class="snapid-legal-pane" id="snapid-pane-privacy" role="tabpanel" aria-labelledby="snapidTabPrivacy">
                    <h1>Política de Privacidade</h1>
                    <div class="snapid-doc-meta">Última atualização: 15 de Julho de 2026 | Versão 2.1</div>
                    
                    <p>A privacidade dos seus dados e a segurança das suas informações são compromissos inegociáveis para o <strong>SnapID</strong>. Esta Política de Privacidade descreve de forma transparente quais dados pessoais tratamos, as finalidades desse tratamento e quais salvaguardas técnicas aplicamos para assegurar a conformidade total com a Lei Geral de Proteção de Dados (LGPD - Lei nº 13.709/2018), alinhada ao <strong>Projeto de Conformidade Simplificado</strong> com base na <strong>Resolução CD/ANPD nº 2/2022</strong>.</p>
                    
                    <h2>1. Dados Pessoais Coletados e Finalidade</h2>
                    <p>Para o funcionamento operacional e administrativo da plataforma, a SnapID coleta dados estritamente necessários do cliente desenvolvedor:</p>
                    <table>
                        <thead>
                            <tr>
                                <th>Dado Coletado</th>
                                <th>Finalidade do Tratamento</th>
                                <th>Base Legal (LGPD)</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr>
                                <td><strong>Nome Completo</strong></td>
                                <td>Identificação do cliente, personalização do suporte e faturamento.</td>
                                <td>Execução de Contrato</td>
                            </tr>
                            <tr>
                                <td><strong>Endereço de E-mail</strong></td>
                                <td>Envio de chaves de API, avisos de cobrança, faturas e comunicações de segurança.</td>
                                <td>Execução de Contrato</td>
                            </tr>
                            <tr>
                                <td><strong>Número de Telefone Celular</strong></td>
                                <td>Autenticação em duas etapas, contato de emergência, suporte e notificações financeiras.</td>
                                <td>Execução de Contrato / Legítimo Interesse</td>
                            </tr>
                        </tbody>
                    </table>
                    
                    <h2>2. Segurança da Informação e Garantias de Infraestrutura</h2>
                    <p>Com base em nossa arquitetura validada cientificamente sob auditoria de segurança da informação, a SnapID garante aos seus clientes toda a segurança lógica e física provida pela infraestrutura de nuvem global da parceira de tecnologia <strong>Google</strong>. A plataforma adota:</p>
                    <ul>
                        <li><strong>Criptografia Avançada em Trânsito:</strong> Todo o tráfego de dados e arquivos trafega exclusivamente sob o protocolo de segurança HTTPS/TLS 1.3, evitando interceptações na rede.</li>
                        <li><strong>Criptografia Avançada em Repouso:</strong> Todos os ativos físicos armazenados são blindados por criptografia simétrica de nível militar AES-256 nativa na infraestrutura Google.</li>
                        <li><strong>Isolamento Lógico Estrito (Multi-Tenant):</strong> Cada conta de desenvolvedor possui um prefixo lógico de namespace exclusivo (Tenant ID no padrão <code>sk_...</code>), mantendo seus arquivos separados de forma estanque e impenetrável em relação aos de outros clientes.</li>
                        <li><strong>Bloqueio de Listagem por Padrão:</strong> A permissão de listagem pública de diretórios/namespaces está permanentemente desativada. Requisições na raiz dos namespaces retornam erro <code>HTTP 403 Forbidden</code>, impedindo varreduras por criminosos digitais.</li>
                        <li><strong>Prevenção IDOR (UUIDv4 de Alta Entropia):</strong> A nomenclatura de arquivos gerada pelo sistema adota o padrão UUID Versão 4, gerando identificadores únicos com 122 bits de entropia física. O número de combinações é de aproximadamente $5.31 \times 10^{36}$, tornando estatisticamente impossível que um arquivo privado não compartilhado seja adivinhado ou acessado por força bruta.</li>
                    </ul>
                    
                    <h2>3. Cookies e Rastreamento</h2>
                    <p>A SnapID utiliza cookies no navegador do usuário nas seguintes condições:</p>
                    <ul>
                        <li><strong>Cookies Essenciais:</strong> Para manutenção do login e autenticação segura no painel do desenvolvedor.</li>
                        <li><strong>Cookies de Melhoria:</strong> Armazenam preferências locais de navegação e layout para otimizar o desempenho visual do sistema.</li>
                        <li><strong>Google Analytics:</strong> Utilizado para coleta de dados de tráfego de forma anônima e agregada, auxiliando na medição de desempenho, velocidade de carregamento e melhoria de rotas do website.</li>
                    </ul>
                    
                    <h2>4. Compartilhamento de Dados com Terceiros</h2>
                    <p>Não vendemos nem alugamos dados pessoais. O compartilhamento ocorre de forma restrita para execução das funções básicas do serviço:</p>
                    <ol>
                        <li><strong>Processadores de Pagamento:</strong> Envio de dados necessários para gateways seguros de processamento de pagamentos (Mercado Pago).</li>
                        <li><strong>Provedores de Infraestrutura:</strong> Hospedagem física dos arquivos e banco de dados sob as garantias globais de segurança da infraestrutura Google.</li>
                    </ol>
                    
                    <h2>5. Direitos dos Titulares e Canal de Atendimento</h2>
                    <p>Como agente de tratamento de pequeno porte aderente ao <strong>Projeto de Conformidade Simplificado</strong> sob a <strong>Resolução CD/ANPD nº 2/2022</strong>, garantimos aos titulares a confirmação de tratamento, acesso, retificação, oposição e eliminação de seus dados pessoais em conformidade com o artigo 18 da LGPD.</p>
                    <p>Para exercer qualquer um de seus direitos, o titular deve entrar em contato conosco diretamente pelo canal oficial: <a href="mailto:opengptx@gmail.com"><strong>opengptx@gmail.com</strong></a>.</p>
                    <p>Os prazos de exclusão de dados na plataforma obedecem aos seguintes critérios:</p>
                    <ul>
                        <li><strong>A pedido do titular:</strong> Ao solicitar a exclusão de seus dados pelo canal de atendimento, todos os dados pessoais e arquivos são eliminados da infraestrutura principal em até 24 horas.</li>
                        <li><strong>Por Inadimplência:</strong> Conforme os Termos de Uso, a inadimplência superior a 30 dias acarreta a exclusão automática e definitiva de todos os dados e arquivos dos servidores da plataforma.</li>
                    </ul>
                </div>
            </div>
            
            <div class="snapid-legal-footer">
                <button class="snapid-legal-close-action" id="snapidLegalCloseBottom">Fechar</button>
            </div>
        </div>
    </div>
    `;

    // Função para injetar o modal no DOM
    function injectModal() {
        if (!document.getElementById('snapidLegalOverlay')) {
            const div = document.createElement('div');
            div.innerHTML = legalModalHTML.trim();
            document.body.appendChild(div.firstChild);
            setupEventListeners();
        }
    }

    // Configura os escutadores de eventos do modal
    function setupEventListeners() {
        const overlay = document.getElementById('snapidLegalOverlay');
        const closeTop = document.getElementById('snapidLegalCloseTop');
        const closeBottom = document.getElementById('snapidLegalCloseBottom');
        const tabTerms = document.getElementById('snapidTabTerms');
        const tabPrivacy = document.getElementById('snapidTabPrivacy');
        const paneTerms = document.getElementById('snapid-pane-terms');
        const panePrivacy = document.getElementById('snapid-pane-privacy');

        function closeModal() {
            overlay.classList.remove('snapid-active');
            document.body.style.overflow = ''; // Habilita o scroll da página novamente
        }

        // Eventos de Fechamento
        closeTop.addEventListener('click', closeModal);
        closeBottom.addEventListener('click', closeModal);
        overlay.addEventListener('click', function (e) {
            if (e.target === overlay) {
                closeModal();
            }
        });

        // Alternar entre Abas
        function switchTab(tabName) {
            if (tabName === 'terms') {
                tabTerms.classList.add('snapid-active');
                tabTerms.setAttribute('aria-selected', 'true');
                paneTerms.classList.add('snapid-active');

                tabPrivacy.classList.remove('snapid-active');
                tabPrivacy.setAttribute('aria-selected', 'false');
                panePrivacy.classList.remove('snapid-active');
            } else if (tabName === 'privacy') {
                tabPrivacy.classList.add('snapid-active');
                tabPrivacy.setAttribute('aria-selected', 'true');
                panePrivacy.classList.add('snapid-active');

                tabTerms.classList.remove('snapid-active');
                tabTerms.setAttribute('aria-selected', 'false');
                paneTerms.classList.remove('snapid-active');
            }
        }

        tabTerms.addEventListener('click', () => switchTab('terms'));
        tabPrivacy.addEventListener('click', () => switchTab('privacy'));

        // Guardar referência global das funções para acionamento
        window._snapidLegal = {
            open: function (initialTab) {
                overlay.classList.add('snapid-active');
                document.body.style.overflow = 'hidden'; // Evita scroll de fundo
                switchTab(initialTab || 'terms');
            }
        };
    }

    // Eventos para abrir o modal ao clicar nos triggers
    function initTriggers() {
        document.addEventListener('click', function (e) {
            const trigger = e.target.closest('.snapid-legal-trigger');
            if (trigger) {
                e.preventDefault();
                injectModal();
                
                const tab = trigger.getAttribute('data-tab') || 'terms';
                
                // Se já estiver injetado e ativo, ou se acabou de injetar
                if (window._snapidLegal) {
                    window._snapidLegal.open(tab);
                } else {
                    // Garantia para o primeiro clique após injeção
                    setTimeout(() => {
                        if (window._snapidLegal) window._snapidLegal.open(tab);
                    }, 50);
                }
            }
        });

        // Fechamento via Tecla ESC
        document.addEventListener('keydown', function (e) {
            if (e.key === 'Escape') {
                const overlay = document.getElementById('snapidLegalOverlay');
                if (overlay && overlay.classList.contains('snapid-active')) {
                    overlay.classList.remove('snapid-active');
                    document.body.style.overflow = '';
                }
            }
        });
    }

    // Inicializa os escutadores globais quando o DOM estiver pronto
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', initTriggers);
    } else {
        initTriggers();
    }
})();
