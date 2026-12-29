import { clear, el } from './dom';

export type FeedbackTone = 'info' | 'success' | 'error';

export interface Feedback {
  clear(): void;
  status(message: string, tone?: 'info' | 'success'): void;
  error(message: string): void;
  summary(title: string, lines: readonly string[], tone?: FeedbackTone): void;
}

function createCloseButton(onClose: () => void): HTMLButtonElement {
  const button = el('button', {
    className: 'feedback-close',
    type: 'button',
    text: '关闭',
    ariaLabel: '关闭提示',
  });
  button.addEventListener('click', onClose);
  return button;
}

const AUTO_DISMISS_MS = 3000;
const LEAVE_MS = 160;

export function createFeedback(container: HTMLElement): Feedback {
  container.classList.add('feedback-area');
  const timers = new Map<HTMLElement, number>();

  function cancelTimer(item: HTMLElement): void {
    const timer = timers.get(item);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timers.delete(item);
    }
  }

  function dismiss(item: HTMLElement): void {
    cancelTimer(item);
    if (!item.isConnected || item.classList.contains('is-leaving')) {
      return;
    }
    item.classList.add('is-leaving');
    const timer = window.setTimeout(() => {
      timers.delete(item);
      item.remove();
    }, LEAVE_MS);
    timers.set(item, timer);
  }

  function appendItem(tone: FeedbackTone, role: 'status' | 'alert', build: (item: HTMLElement) => void): void {
    const item = el('div', { className: `feedback-item feedback-${tone}`, role });
    build(item);
    container.appendChild(item);
    const timer = window.setTimeout(() => {
      timers.delete(item);
      dismiss(item);
    }, AUTO_DISMISS_MS);
    timers.set(item, timer);
  }

  function status(message: string, tone: 'info' | 'success' = 'info'): void {
    appendItem(tone, 'status', (item) => {
      item.appendChild(el('span', { className: 'feedback-text', text: message }));
      item.appendChild(createCloseButton(() => dismiss(item)));
    });
  }

  function error(message: string): void {
    appendItem('error', 'alert', (item) => {
      item.appendChild(el('span', { className: 'feedback-text', text: message }));
      item.appendChild(createCloseButton(() => dismiss(item)));
    });
  }

  function summary(title: string, lines: readonly string[], tone: FeedbackTone = 'info'): void {
    appendItem(tone, tone === 'error' ? 'alert' : 'status', (item) => {
      item.classList.add('feedback-panel');
      const body = el('div', { className: 'feedback-panel-body' });
      body.appendChild(el('strong', { className: 'feedback-panel-title', text: title }));
      if (lines.length > 0) {
        const list = el('ul', { className: 'feedback-panel-list' });
        for (const line of lines) {
          list.appendChild(el('li', { text: line }));
        }
        body.appendChild(list);
      }
      item.appendChild(body);
      item.appendChild(createCloseButton(() => dismiss(item)));
    });
  }

  function clearAll(): void {
    for (const timer of timers.values()) {
      window.clearTimeout(timer);
    }
    timers.clear();
    clear(container);
  }

  return { clear: clearAll, status, error, summary };
}
