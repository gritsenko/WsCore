import { createAvatar, el } from './LobbyUI';
import type { AlertsStatus } from '../app/ChatAlerts';
import type { ApiToken } from '../network/ClientEvents';

/** What the profile dialog shows about us. */
export interface ProfileView {
  name: string;
  about: string;
  avatarUrl: string | null;
  /** The account's login once it is claimed; null while we are a guest. */
  login: string | null;
  /** False until the server knows us as a user (nothing can be edited before that). */
  identified: boolean;
  /** We are a server admin. */
  isAdmin: boolean;
  /** New-message notifications on this device. */
  notifications: AlertsStatus;
  /**
   * Our API tokens (agent access — publishing games); null = not offered (not a server
   * admin) or not loaded yet.
   */
  apiTokens: ApiToken[] | null;
  /** The token just created — shown once, until the dialog closes. */
  newApiToken: string;
  /** The MCP endpoint an agent connects to (for the ready-made command). */
  agentMcpUrl: string;
  /** Hidden from others on the games' leaderboards. */
  leaderboardHidden: boolean;
  /** Voice is available: offer its settings (microphone, speakers). */
  voice: boolean;
  /** When the name / avatar can be changed again (escalating cooldowns); '' = nothing to say. */
  nameHint: string;
  avatarHint: string;
  /** A new avatar would be refused now (still cooling down). */
  avatarLocked: boolean;
}

export interface ProfileHandlers {
  onSave(name: string, about: string): void;
  onAvatarPicked(file: File): void;
  onAvatarRemoved(): void;
  onClaim(login: string, password: string): void;
  onLogout(): void;
  /** Turn new-message notifications on / off on this device (on may ask for the permission). */
  onNotifications(on: boolean): void;
  /** A guest wants to enter an account they already have. */
  onSwitchAccount(): void;
  onCreateApiToken(name: string): void;
  onLeaderboardHidden(hidden: boolean): void;
  onRevokeApiToken(id: string): void;
  /** Open the voice settings (microphone, speakers). */
  onVoiceSettings(): void;
  onClose(): void;
}

/** The part of the dialog a status line belongs to. */
export type ProfileSection =
  'profile' | 'avatar' | 'account' | 'notifications' | 'tokens' | 'leaderboards';

const NOTIFICATION_HINTS: Record<AlertsStatus, string> = {
  on: 'Включены: о новых сообщениях придёт уведомление, даже когда вкладка закрыта.',
  off: 'Узнавайте о новых сообщениях, когда вкладка свёрнута или закрыта.',
  denied:
    'Уведомления запрещены в настройках браузера для этого сайта — разрешите их там, ' +
    'чтобы включить.',
  install:
    'На iPhone и iPad уведомления работают в приложении: «Поделиться» → «На экран „Домой“», ' +
    'затем откройте TOX с экрана «Домой».',
  unsupported: 'Этот браузер не поддерживает уведомления.',
};

export const NAME_MAX_LENGTH = 32;
export const ABOUT_MAX_LENGTH = 190;

/**
 * Our own profile: name, avatar, "about me", and the account — a guest can claim the
 * user with a login + password (so it can be entered from other devices), a claimed
 * account can be left on this device. Purely presentational, like LobbyUI: it reports
 * what the user did through the handlers and shows the outcome it is told.
 */
export default class ProfileDialog {
  private readonly overlay: HTMLDivElement;
  private readonly handlers: ProfileHandlers;
  private view: ProfileView;

  private readonly avatarSlot: HTMLDivElement;
  /** "@login" (or "гость") and the server-admin badge, next to the avatar. */
  private readonly identity: HTMLDivElement;
  private readonly removeAvatarButton: HTMLButtonElement;
  private readonly uploadAvatarButton: HTMLButtonElement;
  private readonly avatarHint: HTMLDivElement;
  private readonly nameInput: HTMLInputElement;
  private readonly nameHint: HTMLDivElement;
  private readonly aboutInput: HTMLTextAreaElement;
  private readonly aboutCounter: HTMLSpanElement;
  private readonly accountSection: HTMLDivElement;
  private readonly notificationsSection: HTMLDivElement;
  private readonly tokensSection: HTMLDivElement;
  private readonly leaderboardsSection: HTMLDivElement;
  private readonly leaderboardHidden: HTMLInputElement;
  private readonly voiceSection: HTMLDivElement;
  /** What the tokens section was last built for. */
  private tokensKey = '';
  /** The status the notifications section was last built for. */
  private notificationsKey: AlertsStatus | '' = '';
  private readonly statusLines = new Map<ProfileSection, HTMLDivElement>();
  /** Which view the account section was last built for (rebuilt only when it changes). */
  private accountKey = '';

  private readonly onKeyDown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') this.handlers.onClose();
  };

  constructor(view: ProfileView, handlers: ProfileHandlers) {
    this.view = view;
    this.handlers = handlers;

    this.overlay = el('div', 'lobby-dialog-overlay');
    this.overlay.onpointerdown = e => {
      if (e.target === this.overlay) handlers.onClose();
    };

    const dialog = el('div', 'lobby-dialog');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-label', 'Профиль');
    this.overlay.appendChild(dialog);

    const header = el('div', 'lobby-dialog-header');
    header.appendChild(el('span', 'lobby-dialog-title', 'Профиль'));
    const close = el('button', 'lobby-dialog-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', 'Закрыть');
    close.onclick = () => handlers.onClose();
    header.appendChild(close);
    dialog.appendChild(header);

    // ---- avatar ----
    const avatarRow = el('div', 'lobby-dialog-avatar-row');
    this.avatarSlot = el('div', 'lobby-dialog-avatar');
    avatarRow.appendChild(this.avatarSlot);

    const avatarActions = el('div', 'lobby-dialog-avatar-actions');
    this.identity = el('div', 'lobby-dialog-identity');
    avatarActions.appendChild(this.identity);
    const fileInput = el('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.hidden = true;
    fileInput.id = 'lobby-avatar-file';
    fileInput.onchange = () => {
      const file = fileInput.files?.[0];
      fileInput.value = ''; // picking the same file again must fire `change` again
      if (file) handlers.onAvatarPicked(file);
    };
    const upload = el('button', 'lobby-dialog-button', 'Загрузить аватар');
    upload.type = 'button';
    upload.onclick = () => fileInput.click();
    this.uploadAvatarButton = upload;
    this.removeAvatarButton = el(
      'button',
      'lobby-dialog-button lobby-dialog-button-quiet',
      'Удалить'
    );
    this.removeAvatarButton.type = 'button';
    this.removeAvatarButton.onclick = () => handlers.onAvatarRemoved();
    const avatarButtons = el('div', 'lobby-dialog-buttons');
    avatarButtons.append(upload, this.removeAvatarButton, fileInput);
    avatarActions.appendChild(avatarButtons);
    this.avatarHint = el('div', 'lobby-dialog-hint');
    avatarActions.appendChild(this.avatarHint);
    avatarActions.appendChild(this.statusLine('avatar'));
    avatarRow.appendChild(avatarActions);
    dialog.appendChild(avatarRow);

    // ---- name + about ----
    dialog.appendChild(el('label', 'lobby-dialog-label', 'Имя'));
    this.nameInput = el('input', 'lobby-dialog-input');
    this.nameInput.type = 'text';
    this.nameInput.maxLength = NAME_MAX_LENGTH;
    this.nameInput.value = view.name;
    dialog.appendChild(this.nameInput);
    this.nameHint = el('div', 'lobby-dialog-hint');
    dialog.appendChild(this.nameHint);

    const aboutLabel = el('label', 'lobby-dialog-label', 'О себе');
    this.aboutCounter = el('span', 'lobby-dialog-counter');
    aboutLabel.appendChild(this.aboutCounter);
    dialog.appendChild(aboutLabel);
    this.aboutInput = el('textarea', 'lobby-dialog-input lobby-dialog-textarea');
    this.aboutInput.maxLength = ABOUT_MAX_LENGTH;
    this.aboutInput.rows = 3;
    this.aboutInput.placeholder = 'Пара слов о себе — их увидят в вашей карточке';
    this.aboutInput.value = view.about;
    this.aboutInput.oninput = () => this.updateCounter();
    dialog.appendChild(this.aboutInput);

    const saveRow = el('div', 'lobby-dialog-buttons');
    const save = el('button', 'lobby-dialog-button lobby-dialog-button-primary', 'Сохранить');
    save.type = 'button';
    save.onclick = () => {
      const name = this.nameInput.value.trim();
      if (!name) {
        this.showStatus('profile', 'Имя не может быть пустым', true);
        return;
      }
      handlers.onSave(name, this.aboutInput.value.trim());
    };
    saveRow.appendChild(save);
    saveRow.appendChild(this.statusLine('profile'));
    dialog.appendChild(saveRow);

    // ---- notifications ----
    this.notificationsSection = el('div', 'lobby-dialog-account lobby-dialog-notifications');
    dialog.appendChild(this.notificationsSection);

    // ---- voice ----
    this.voiceSection = el('div', 'lobby-dialog-account');
    const voiceButton = el('button', 'lobby-dialog-button', 'Микрофон и динамики');
    voiceButton.type = 'button';
    voiceButton.id = 'lobby-profile-voice';
    voiceButton.onclick = () => handlers.onVoiceSettings();
    const voiceRow = el('div', 'lobby-dialog-buttons');
    voiceRow.appendChild(voiceButton);
    this.voiceSection.append(
      el('div', 'lobby-dialog-section-title', 'Голос'),
      el(
        'div',
        'lobby-dialog-hint',
        'Какой микрофон и какие динамики использовать в голосовых каналах.'
      ),
      voiceRow
    );
    dialog.appendChild(this.voiceSection);

    // ---- leaderboards ----
    this.leaderboardsSection = el('div', 'lobby-dialog-account');
    this.leaderboardsSection.appendChild(
      el('div', 'lobby-dialog-section-title', 'Таблицы рекордов')
    );
    const hiddenRow = el('label', 'lobby-dialog-check');
    this.leaderboardHidden = el('input');
    this.leaderboardHidden.type = 'checkbox';
    this.leaderboardHidden.id = 'lobby-leaderboard-hidden';
    this.leaderboardHidden.checked = view.leaderboardHidden;
    this.leaderboardHidden.onchange = () =>
      handlers.onLeaderboardHidden(this.leaderboardHidden.checked);
    hiddenRow.append(
      this.leaderboardHidden,
      document.createTextNode(' Скрыть меня из таблиц рекордов')
    );
    this.leaderboardsSection.append(
      hiddenRow,
      el(
        'div',
        'lobby-dialog-hint',
        'Результаты сохраняются, но другие игроки их не видят. Вы своё место видите.'
      ),
      this.statusLine('leaderboards')
    );
    dialog.appendChild(this.leaderboardsSection);

    // ---- account ----
    this.accountSection = el('div', 'lobby-dialog-account');
    dialog.appendChild(this.accountSection);

    // ---- agent access (server admins) ----
    this.tokensSection = el('div', 'lobby-dialog-account lobby-dialog-tokens');
    dialog.appendChild(this.tokensSection);

    this.render();
    this.updateCounter();
    (document.getElementById('lobby-container') ?? document.body).appendChild(this.overlay);
    document.addEventListener('keydown', this.onKeyDown);
  }

  /** Our profile changed on the server (or we got identified): refresh what is shown. */
  update(view: ProfileView): void {
    // What the user is typing is theirs; only fields they have not touched follow.
    if (this.nameInput.value === this.view.name) this.nameInput.value = view.name;
    if (this.aboutInput.value === this.view.about) this.aboutInput.value = view.about;
    this.view = view;
    this.render();
    this.updateCounter();
  }

  /** Show the outcome of an action next to the controls that started it. */
  showStatus(section: ProfileSection, text: string, isError = false): void {
    const line = this.statusLines.get(section);
    if (!line) return;
    line.textContent = text;
    line.hidden = !text;
    line.classList.toggle('lobby-dialog-status-error', isError);
  }

  destroy(): void {
    document.removeEventListener('keydown', this.onKeyDown);
    this.overlay.remove();
  }

  private statusLine(section: ProfileSection): HTMLDivElement {
    const line = el('div', 'lobby-dialog-status');
    line.hidden = true;
    this.statusLines.set(section, line);
    return line;
  }

  private updateCounter(): void {
    this.aboutCounter.textContent = `${this.aboutInput.value.length}/${ABOUT_MAX_LENGTH}`;
  }

  private renderNotifications(): void {
    const status = this.view.notifications;
    if (status === this.notificationsKey) return;
    this.notificationsKey = status;
    const line = this.statusLine('notifications');
    this.notificationsSection.replaceChildren(
      el('div', 'lobby-dialog-section-title', 'Уведомления'),
      el('div', 'lobby-dialog-hint', NOTIFICATION_HINTS[status])
    );
    if (status !== 'on' && status !== 'off') return;
    const toggle =
      status === 'on'
        ? el('button', 'lobby-dialog-button lobby-dialog-button-quiet', 'Выключить')
        : el('button', 'lobby-dialog-button lobby-dialog-button-primary', 'Включить уведомления');
    toggle.type = 'button';
    toggle.id = 'lobby-notifications-toggle';
    toggle.onclick = () => this.handlers.onNotifications(status !== 'on');
    const row = el('div', 'lobby-dialog-buttons');
    row.append(toggle, line);
    this.notificationsSection.appendChild(row);
  }

  private commandBox(text: string): HTMLInputElement {
    const box = el('input', 'lobby-dialog-input lobby-dialog-token');
    box.readOnly = true;
    box.value = text;
    box.onfocus = () => box.select();
    return box;
  }

  private renderTokens(): void {
    const { apiTokens, newApiToken } = this.view;
    const key = JSON.stringify([apiTokens, newApiToken]);
    if (key === this.tokensKey) return;
    this.tokensKey = key;
    this.tokensSection.hidden = apiTokens === null;
    if (apiTokens === null) {
      this.tokensSection.replaceChildren();
      return;
    }
    const status = this.statusLine('tokens');
    this.tokensSection.replaceChildren(
      el('div', 'lobby-dialog-section-title', 'Доступ для агента'),
      el(
        'div',
        'lobby-dialog-hint',
        'Токен, которым агент (MCP) или скрипт (REST /api/games) публикует игры в раздел «Игры». ' +
          'Действует от вашего имени; показывается один раз.'
      )
    );

    if (newApiToken) {
      const box = el('input', 'lobby-dialog-input lobby-dialog-token');
      box.readOnly = true;
      box.value = newApiToken;
      box.onfocus = () => box.select();
      const copy = el('button', 'lobby-dialog-button', 'Скопировать');
      copy.type = 'button';
      copy.onclick = () =>
        void navigator.clipboard
          ?.writeText(newApiToken)
          .then(() => (copy.textContent = 'Скопировано'));
      const row = el('div', 'lobby-dialog-buttons');
      row.append(copy);
      this.tokensSection.append(
        el(
          'div',
          'lobby-dialog-hint',
          'Новый токен — сохраните его сейчас, потом его не показать:'
        ),
        box,
        row,
        // Into a terminal, not into the agent's chat: there the token would end up in its transcript.
        el('div', 'lobby-dialog-hint', 'Подключить агента (вставьте в терминал, не в чат агента):'),
        this.commandBox(
          `claude mcp add --transport http --scope user tox ${this.view.agentMcpUrl} ` +
            `--header "Authorization: Bearer ${newApiToken}"`
        )
      );
    }

    for (const token of apiTokens) {
      const line = el('div', 'lobby-dialog-token-row');
      const used = token.lastUsedMs
        ? `использован ${new Date(token.lastUsedMs).toLocaleDateString('ru-RU')}`
        : 'не использовался';
      line.append(
        el('span', 'lobby-dialog-token-name', token.name || 'без имени'),
        el(
          'span',
          'lobby-dialog-hint',
          `создан ${new Date(token.createdMs).toLocaleDateString('ru-RU')} · ${used}`
        )
      );
      const revoke = el('button', 'lobby-dialog-button lobby-dialog-button-quiet', 'Отозвать');
      revoke.type = 'button';
      revoke.onclick = () => this.handlers.onRevokeApiToken(token.id);
      line.appendChild(revoke);
      this.tokensSection.appendChild(line);
    }

    const name = el('input', 'lobby-dialog-input');
    name.type = 'text';
    name.placeholder = 'Название токена (например, «claude на ноутбуке»)';
    name.maxLength = 40;
    const create = el('button', 'lobby-dialog-button lobby-dialog-button-primary', 'Создать токен');
    create.type = 'button';
    create.onclick = () => this.handlers.onCreateApiToken(name.value.trim());
    const row = el('div', 'lobby-dialog-buttons');
    row.append(create, status);
    this.tokensSection.append(name, row);
  }

  private render(): void {
    const { view } = this;
    this.avatarSlot.replaceChildren(createAvatar(view.name, 'lg', undefined, view.avatarUrl));
    this.removeAvatarButton.hidden = !view.avatarUrl;
    this.uploadAvatarButton.disabled = view.avatarLocked;
    this.avatarHint.textContent = view.avatarHint;
    this.avatarHint.hidden = !view.avatarHint;
    this.nameHint.textContent = view.nameHint;
    this.nameHint.hidden = !view.nameHint;
    this.identity.replaceChildren(
      view.login
        ? el('span', 'lobby-dialog-identity-login', `@${view.login}`)
        : el('span', 'lobby-dialog-identity-guest', view.identified ? 'гость' : '')
    );
    if (view.isAdmin) this.identity.appendChild(el('span', 'lobby-role-badge', 'админ сервера'));

    this.renderNotifications();
    this.renderTokens();
    this.leaderboardsSection.hidden = !view.identified;
    this.voiceSection.hidden = !view.voice;
    this.leaderboardHidden.checked = view.leaderboardHidden;

    const accountKey = `${view.identified}|${view.login ?? ''}`;
    if (accountKey === this.accountKey) return;
    this.accountKey = accountKey;
    // The section is rebuilt, so its status line is a new element.
    const status = this.statusLine('account');
    this.accountSection.replaceChildren(el('div', 'lobby-dialog-section-title', 'Аккаунт'));

    if (!view.identified) {
      this.accountSection.appendChild(
        el(
          'div',
          'lobby-dialog-hint',
          'Подключение к серверу… Профиль станет доступен через секунду.'
        )
      );
    } else if (view.login) {
      const line = el('div', 'lobby-dialog-hint', 'Аккаунт закреплён за вами. Логин: ');
      line.appendChild(el('b', 'lobby-dialog-login', view.login));
      this.accountSection.appendChild(line);
      const logout = el(
        'button',
        'lobby-dialog-button lobby-dialog-button-quiet',
        'Выйти на этом устройстве'
      );
      logout.type = 'button';
      logout.onclick = () => this.handlers.onLogout();
      const row = el('div', 'lobby-dialog-buttons');
      row.append(logout, status);
      this.accountSection.appendChild(row);
    } else {
      this.accountSection.appendChild(
        el(
          'div',
          'lobby-dialog-hint',
          'Сейчас вы гость: аккаунт существует только в этом браузере. Задайте логин и пароль, ' +
            'чтобы закрепить его за собой и входить с других устройств.'
        )
      );
      const login = el('input', 'lobby-dialog-input');
      login.type = 'text';
      login.placeholder = 'Логин (латиница, цифры, . _ -)';
      login.maxLength = 32;
      login.autocomplete = 'username';
      login.autocapitalize = 'none';
      login.spellcheck = false;
      const password = el('input', 'lobby-dialog-input');
      password.type = 'password';
      password.placeholder = 'Пароль (не короче 8 символов)';
      password.maxLength = 128;
      password.autocomplete = 'new-password';
      const claim = el(
        'button',
        'lobby-dialog-button lobby-dialog-button-primary',
        'Закрепить аккаунт'
      );
      claim.type = 'button';
      claim.onclick = () => this.handlers.onClaim(login.value.trim(), password.value);
      const row = el('div', 'lobby-dialog-buttons');
      row.append(claim, status);
      const existing = el('button', 'lobby-dialog-link', 'У меня уже есть аккаунт — войти');
      existing.type = 'button';
      existing.onclick = () => this.handlers.onSwitchAccount();
      this.accountSection.append(login, password, row, existing);
    }
  }
}
