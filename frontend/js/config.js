// ==================== CONFIGURAÇÕES E PARÂMETROS PADRÃO ====================
const DEFAULT_LOGO = 'assets/logo.jpg';
const DEFAULT_VID  = 'assets/video.mp4';

const STORAGE_KEY = 'solutec_v1';
const THEME_KEY   = 'solutec_theme';
const TOKEN_KEY   = 'solutec_token';

const ROLES  = { adm: 'ADM', dono: 'Dono', func: 'Funcionário' };
const STATUS = ['Agendado', 'Em serviço', 'Concluído'];
const PERM_LABELS = {
  add: 'Adicionar',
  edit: 'Editar',
  move: 'Mover / Reagendar',
  del: 'Excluir',
  est: 'Mexer no estoque',
  nota: 'Editar modelo da nota'
};
const PAY_METHODS = ['Pix', 'Cartão de Crédito', 'Cartão de Débito', 'Dinheiro', 'Transferência'];

const PD = {
  painel:   ['🏁', 'Painel', 'Visão geral e indicadores da oficina', '#d10f1a'],
  agenda:   ['📅', 'Agenda', 'Serviços marcados, em andamento e concluídos', '#e0462f'],
  clientes: ['👤', 'Clientes', 'Clientes, veículos e histórico completo', '#3f7cac'],
  estoque:  ['📦', 'Estoque', 'Produtos, entradas, saídas e alertas', '#c98a00'],
  nota:     ['🧾', 'Nota / Recibo', 'Emissão de recibos, itens e impressão', '#2f8f6b'],
  sol:      ['📨', 'Solicitações', 'Orçamentos, fotos e visitas recebidos pelo site', '#0e8fa3'],
  gal:      ['🖼️', 'Galeria', 'Fotos, vídeos e Instagram do site', '#b5476b'],
  admin:    ['⚙️', 'Administração', 'Perfis, identidade, integrações e backup', '#7a4fd1']
};

const PB = {
  inicio:    ['🏠', 'Início', 'Vidros automotivos, polimento técnico e estética', '#d10f1a'],
  orcamento: ['💬', 'Solicitar orçamento', 'Envie os detalhes e fotos do seu veículo', '#e0462f'],
  visita:    ['🗓️', 'Marcar visita', 'Escolha o melhor dia e horário disponível', '#3f7cac'],
  agenda:    ['🕒', 'Agenda', 'Consulte horários livres e ocupados', '#2f8f6b'],
  galeria:   ['📸', 'Galeria', 'Serviços realizados, vídeos e Instagram oficial', '#c98a00'],
  contato:   ['📍', 'Localização', 'Mapa interativo, endereço e canais de atendimento', '#7a4fd1']
};

const WK = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const MONTHS_PT = ['Jan', 'Fev', 'Mar', 'Abr', 'Mai', 'Jun', 'Jul', 'Ago', 'Set', 'Out', 'Nov', 'Dez'];
const SERV_ICONS = ['🪟', '🔧', '🚗', '✨', '🧽', '💧'];
const SOCIALS = [
  ['ig', '📷 Instagram'],
  ['fb', '👍 Facebook'],
  ['tt', '🎵 TikTok'],
  ['yt', '▶️ YouTube']
];

const defaultDB = () => ({
  users: [
    { u: 'adm',  p: 'adm123',  role: 'adm',  n: 'Administrador' },
    { u: 'dono', p: 'dono123', role: 'dono', n: 'Dono' },
    { u: 'func', p: 'func123', role: 'func', n: 'Funcionário' }
  ],
  perms: {
    dono: { add: 1, edit: 1, move: 1, del: 1, est: 1, nota: 1 },
    func: { add: 1, edit: 1, move: 1, del: 0, est: 1, nota: 0 }
  },
  site: {
    name: 'SOLUTEC',
    tag: 'Polimentos e Parabrisas',
    phone: '(61) 99277-1218',
    doc: '',
    pixKey: '',
    slogan: 'Especialistas em vidros automotivos · Estética automóvel e polimentos',
    addr: 'Quadra ac, 401 - módulo 4 casa 02 lote 38 - Céu azul, Valparaíso de Goiás - GO, 72871-032',
    mapUrl: 'https://maps.app.goo.gl/RGHyjQrHPcxrTMjh6',
    mapEmbed: '',
    open: '08:00',
    close: '18:00',
    about: 'A SOLUTEC é especializada em vidros automotivos e estética automóvel. Cuidamos de para-brisas e vidros do seu veículo e fazemos polimentos técnicos para devolver brilho e proteção à pintura.',
    ig: 'https://www.instagram.com/solutec.polimentos_e_parabrisa/',
    igEmbed: 1,
    igToken: '',
    waChatOn: 1,
    waChatMsg: 'Olá! 👋 Bem-vindo à SOLUTEC. Como podemos ajudar o seu veículo hoje?',
    fb: '', tt: '', yt: '',
    msgs: [
      'Polimento técnico a cada 6 meses mantém a pintura protegida e brilhando.',
      'Trinca no para-brisa? Não espere crescer: um reparo rápido pode evitar a troca.',
      'Troque as palhetas do limpador a cada 12 meses para enxergar bem na chuva.',
      'Cristalização de vidros melhora a visibilidade em dias de chuva.',
      'Estética automotiva: seu carro valorizado e protegido do sol.'
    ]
  },
  media: {
    logo: '',
    wm: '',
    hero: '',
    servIcons: {}
  },
  pages: {},
  ag: [],
  cl: [],
  sol: [],
  gal: [],
  movs: [],
  seq: { c: 0, s: 0, a: 0 },
  notas: [],
  busySlots: [],
  serv: [
    'Troca de para-brisas|Instalação com boa vedação e acabamento limpo.',
    'Reparo de trincas|Conserte a trinca cedo e evite trocar o vidro.',
    'Vidros automotivos|Laterais, traseiros e vigias para o seu modelo.',
    'Polimento técnico|Remove riscos e oxidação e devolve o brilho da pintura.',
    'Estética automóvel|Limpeza e cuidados que valorizam o veículo.',
    'Cristalização e proteção|Mais proteção e visibilidade em dias de chuva.'
  ],
  it: [
    ['Massa de polimento', 'Polimento', 12, 4, 45],
    ['Boina de espuma', 'Polimento', 20, 6, 28],
    ['Cola PU para-brisa', 'Vidros', 8, 3, 62],
    ['Kit reparo de trinca', 'Vidros', 5, 2, 90],
    ['Palheta de limpador', 'Vidros', 16, 6, 35],
    ['Cera cristalizadora', 'Estética', 9, 3, 54]
  ].map((a, i) => ({ id: 'i' + i, n: a[0], cat: a[1], q: a[2], m: a[3], v: a[4], img: '' })),
  nota: {
    head: 'SOLUTEC',
    sub: 'Especialistas em vidros automotivos · Estética automóvel e polimentos',
    foot: 'Obrigado pela preferência!',
    terms: 'Garantia conforme o serviço executado. Retire o veículo em até 48h após o aviso.',
    ph: 1,
    next: 1
  }
});
