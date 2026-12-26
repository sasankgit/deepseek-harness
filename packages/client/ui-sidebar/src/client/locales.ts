/** `sidebar` namespace dictionaries for shell controls and global panels. */

/** Simplified Chinese dictionary (the key-set source of truth). */
export const zh = {
  'session.new': '新会话',
  'session.new.label': '新建会话',
  'toggle.open': '打开侧边栏',
  'toggle.collapse': '收起侧边栏',
  'panels.label': '全局面板',
  'navigation.label': '导航',
  'panels.more': '更多',
  'version.copied': '版本号复制成功',
  'session.refreshTools': '刷新工具',
  'session.refreshTools.label': '刷新工具连接',
  'session.refreshTools.confirm': '浏览器操作正在进行。仍要刷新工具连接吗？',
  'session.refreshTools.failed': '工具连接刷新失败',
} satisfies Record<string, string>

/** The sidebar namespace key union. */
export type SidebarKey = keyof typeof zh

/** English dictionary, checked complete against the zh key set. */
export const en = {
  'session.new': 'New Session',
  'session.new.label': 'New session',
  'toggle.open': 'Open sidebar',
  'toggle.collapse': 'Collapse sidebar',
  'panels.label': 'Global panels',
  'navigation.label': 'Navigation',
  'panels.more': 'More',
  'version.copied': 'Version copied',
  'session.refreshTools': 'Refresh tools',
  'session.refreshTools.label': 'Refresh tool connections',
  'session.refreshTools.confirm': 'A browser action is running. Refresh tool connections anyway?',
  'session.refreshTools.failed': 'Tool connections could not be refreshed',
} satisfies Record<SidebarKey, string>

/** Japanese copy, checked against the English keys. */
export const ja = {
  'session.new': '新規セッション',
  'session.new.label': '新規セッション',
  'toggle.open': 'サイドバーを開く',
  'toggle.collapse': 'サイドバーを折りたたむ',
  'panels.label': 'グローバルパネル',
  'navigation.label': 'ナビゲーション',
  'panels.more': 'その他',
  'version.copied': 'バージョンをコピーしました',
  'session.refreshTools': 'ツールを更新',
  'session.refreshTools.label': 'ツール接続を更新',
  'session.refreshTools.confirm': 'ブラウザー操作が実行中です。ツール接続を更新しますか？',
  'session.refreshTools.failed': 'ツール接続を更新できませんでした',
} satisfies Record<keyof typeof en, string>

/** Spanish dictionary, checked against the English keys. */
export const es = {
  'session.new': 'Nueva sesión',
  'session.new.label': 'Nueva sesión',
  'toggle.open': 'Abrir barra lateral',
  'toggle.collapse': 'Contraer barra lateral',
  'panels.label': 'Paneles globales',
  'navigation.label': 'Navegación',
  'panels.more': 'Más',
  'version.copied': 'Versión copiada',
  'session.refreshTools': 'Actualizar herramientas',
  'session.refreshTools.label': 'Actualizar conexiones de herramientas',
  'session.refreshTools.confirm': 'Hay una acción de navegador en curso. ¿Actualizar las conexiones de herramientas de todos modos?',
  'session.refreshTools.failed': 'No se pudieron actualizar las conexiones de herramientas',
} satisfies Record<keyof typeof en, string>

/** French dictionary, checked against the English keys. */
export const fr = {
  'session.new': 'Nouvelle séance',
  'session.new.label': 'Nouvelle séance',
  'toggle.open': 'Ouvrir la barre latérale',
  'toggle.collapse': 'Réduire la barre latérale',
  'panels.label': 'Panneaux globaux',
  'navigation.label': 'Navigation',
  'panels.more': 'Plus',
  'version.copied': 'Version copiée',
  'session.refreshTools': 'Actualiser les outils',
  'session.refreshTools.label': 'Actualiser les connexions d’outils',
  'session.refreshTools.confirm': 'Une action de navigateur est en cours. Actualiser les connexions d’outils quand même ?',
  'session.refreshTools.failed': 'Échec de l’actualisation des connexions d’outils',
} satisfies Record<keyof typeof en, string>

/** German dictionary, checked against the English keys. */
export const de = {
  'session.new': 'Neue Sitzung',
  'session.new.label': 'Neue Sitzung',
  'toggle.open': 'Seitenleiste öffnen',
  'toggle.collapse': 'Seitenleiste einklappen',
  'panels.label': 'Globale Bereiche',
  'navigation.label': 'Navigation',
  'panels.more': 'Mehr',
  'version.copied': 'Version kopiert',
  'session.refreshTools': 'Tools aktualisieren',
  'session.refreshTools.label': 'Tool-Verbindungen aktualisieren',
  'session.refreshTools.confirm': 'Eine Browser-Aktion läuft. Tool-Verbindungen trotzdem aktualisieren?',
  'session.refreshTools.failed': 'Tool-Verbindungen konnten nicht aktualisiert werden',
} satisfies Record<keyof typeof en, string>

/** Russian dictionary, checked against the English keys. */
export const ru = {
  'session.new': 'Новая сессия',
  'session.new.label': 'Новая сессия',
  'toggle.open': 'Открыть боковую панель',
  'toggle.collapse': 'Свернуть боковую панель',
  'panels.label': 'Глобальные панели',
  'navigation.label': 'Навигация',
  'panels.more': 'Ещё',
  'version.copied': 'Версия скопирована',
  'session.refreshTools': 'Обновить инструменты',
  'session.refreshTools.label': 'Обновить соединения инструментов',
  'session.refreshTools.confirm': 'Выполняется действие в браузере. Всё равно обновить соединения инструментов?',
  'session.refreshTools.failed': 'Не удалось обновить соединения инструментов',
} satisfies Record<keyof typeof en, string>

/** Portuguese dictionary, checked against the English keys. */
export const pt = {
  'session.new': 'Nova sessão',
  'session.new.label': 'Nova sessão',
  'toggle.open': 'Abrir barra lateral',
  'toggle.collapse': 'Recolher barra lateral',
  'panels.label': 'Painéis globais',
  'navigation.label': 'Navegação',
  'panels.more': 'Mais',
  'version.copied': 'Versão copiada',
  'session.refreshTools': 'Atualizar ferramentas',
  'session.refreshTools.label': 'Atualizar conexões de ferramentas',
  'session.refreshTools.confirm': 'Uma ação do navegador está em andamento. Atualizar as conexões de ferramentas mesmo assim?',
  'session.refreshTools.failed': 'Não foi possível atualizar as conexões de ferramentas',
} satisfies Record<keyof typeof en, string>
