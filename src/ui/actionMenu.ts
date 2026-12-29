import { el } from './dom';

export interface ActionMenuItem {
  label: string;
  onSelect(): void;
  disabled?: boolean;
  disabledReason?: string;
  danger?: boolean;
  separatorBefore?: boolean;
}

export interface ActionMenuOptions {
  label: string;
  items: readonly ActionMenuItem[];
  triggerText?: string;
  triggerClassName?: string;
  disabled?: boolean;
}

let activeMenuClose: (() => void) | null = null;

export function closeActiveActionMenu(): void {
  activeMenuClose?.();
}

export function createActionMenu(options: ActionMenuOptions): HTMLElement {
  const wrapper = el('div', { className: 'action-menu' });
  const trigger = el('button', {
    className: options.triggerClassName ?? 'row-menu-trigger',
    type: 'button',
    text: options.triggerText ?? '⋯',
    title: options.label,
    ariaLabel: options.label,
    disabled: options.disabled === true,
    attrs: { 'aria-haspopup': 'menu', 'aria-expanded': 'false' },
  });
  const menu = el('div', {
    className: 'action-menu-panel',
    role: 'menu',
    ariaLabel: options.label,
    hidden: true,
  });

  const buttons: HTMLButtonElement[] = [];

  for (const item of options.items) {
    if (item.separatorBefore === true) {
      menu.appendChild(el('div', { className: 'action-menu-separator', role: 'separator' }));
    }
    const className = item.danger === true ? 'action-menu-item is-danger' : 'action-menu-item';
    const button = el('button', {
      className,
      type: 'button',
      role: 'menuitem',
      text: item.label,
      disabled: item.disabled === true,
      title: item.disabled === true ? item.disabledReason : undefined,
      attrs: { tabindex: '-1' },
    });
    if (item.disabled === true && item.disabledReason !== undefined) {
      button.setAttribute('aria-description', item.disabledReason);
    }
    button.addEventListener('click', () => {
      if (button.disabled) {
        return;
      }
      close(true);
      item.onSelect();
    });
    buttons.push(button);
    menu.appendChild(button);
  }

  function focusableButtons(): HTMLButtonElement[] {
    return buttons.filter((button) => !button.disabled);
  }

  function focusFirst(): void {
    focusableButtons()[0]?.focus();
  }

  function focusLast(): void {
    const enabled = focusableButtons();
    enabled[enabled.length - 1]?.focus();
  }

  function handleOutsidePointer(event: PointerEvent): void {
    if (event.target instanceof Node && wrapper.contains(event.target)) {
      return;
    }
    close(false);
  }

  function handleMenuKeydown(event: KeyboardEvent): void {
    const enabled = focusableButtons();
    const currentIndex = enabled.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
      return;
    }
    if (event.key === 'Tab') {
      close(false);
      return;
    }
    if (enabled.length === 0) {
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      const nextIndex =
        currentIndex === -1
          ? (step === 1 ? 0 : enabled.length - 1)
          : (currentIndex + step + enabled.length) % enabled.length;
      enabled[nextIndex]?.focus();
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      const target = event.key === 'Home' ? enabled[0] : enabled[enabled.length - 1];
      target?.focus();
    }
  }

  function positionMenu(): void {
    menu.classList.remove('is-up');
    const bounds = trigger.closest<HTMLElement>('.manager-content') ?? document.documentElement;
    const boundsRect = bounds.getBoundingClientRect();
    const triggerRect = trigger.getBoundingClientRect();
    const menuHeight = menu.offsetHeight;
    const spaceBelow = boundsRect.bottom - triggerRect.bottom;
    const spaceAbove = triggerRect.top - boundsRect.top;
    if (spaceBelow < menuHeight + 8 && spaceAbove > spaceBelow) {
      menu.classList.add('is-up');
    }
  }

  function close(restoreFocus: boolean): void {
    if (menu.hidden) {
      return;
    }
    menu.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', handleOutsidePointer, true);
    menu.removeEventListener('keydown', handleMenuKeydown);
    if (activeMenuClose === closeActive) {
      activeMenuClose = null;
    }
    if (restoreFocus && trigger.isConnected) {
      trigger.focus();
    }
  }

  function closeActive(): void {
    close(false);
  }

  function open(initialFocus: 'first' | 'last' = 'first'): void {
    closeActiveActionMenu();
    menu.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    menu.addEventListener('keydown', handleMenuKeydown);
    document.addEventListener('pointerdown', handleOutsidePointer, true);
    activeMenuClose = closeActive;
    positionMenu();
    if (initialFocus === 'last') {
      focusLast();
    } else {
      focusFirst();
    }
  }

  function handleTriggerKeydown(event: KeyboardEvent): void {
    if (event.target !== trigger) {
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      open(event.key === 'ArrowUp' ? 'last' : 'first');
    }
  }

  wrapper.addEventListener('keydown', handleTriggerKeydown);

  trigger.addEventListener('click', () => {
    if (menu.hidden) {
      open();
    } else {
      close(true);
    }
  });

  menu.addEventListener('click', (event) => {
    event.stopPropagation();
  });

  wrapper.appendChild(trigger);
  wrapper.appendChild(menu);
  return wrapper;
}
