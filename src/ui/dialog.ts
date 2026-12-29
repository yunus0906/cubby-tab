import { normalizeTagColor } from '../utils/color';
import { el } from './dom';

export interface SelectOption {
  value: string;
  label: string;
}

export interface FormDialogField {
  name: string;
  label: string;
  type?: 'text' | 'select' | 'checkbox' | 'radio' | 'color';
  value?: string | boolean;
  options?: readonly SelectOption[];
  placeholder?: string;
  hint?: string;
  color?: string;
}

export interface FormDialogSubmitResult {
  close: boolean;
  error?: string;
}

export type FormDialogSubmit = (
  values: Record<string, string | boolean>,
) => FormDialogSubmitResult | Promise<FormDialogSubmitResult>;

export interface FormDialogOptions {
  title: string;
  description?: string;
  details?: readonly string[];
  fields?: readonly FormDialogField[];
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  onSubmit?: FormDialogSubmit;
}

export interface ConfirmDialogOptions {
  title: string;
  message: string;
  details?: readonly string[];
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
}

let dialogCounter = 0;

function nextDialogId(): string {
  dialogCounter += 1;
  return `cubbytab-dialog-${dialogCounter}`;
}

function isFocusable(element: HTMLElement): boolean {
  if (element.hasAttribute('disabled') || element.hidden) {
    return false;
  }
  if (element.hasAttribute('tabindex') && element.getAttribute('tabindex') === '-1') {
    return false;
  }
  return true;
}

export function openFormDialog(
  options: FormDialogOptions,
): Promise<Record<string, string | boolean> | null> {
  const titleId = `${nextDialogId()}-title`;
  const fields = options.fields ?? [];
  const dialog = el('dialog', {
    className: options.danger === true ? 'dialog dialog-danger' : 'dialog',
  });
  dialog.setAttribute('aria-labelledby', titleId);

  const form = el('div', { className: 'dialog-body' });
  form.appendChild(el('h2', { className: 'dialog-title', id: titleId, text: options.title }));
  if (options.description !== undefined && options.description !== '') {
    form.appendChild(el('p', { className: 'dialog-description', text: options.description }));
  }
  if (options.details !== undefined && options.details.length > 0) {
    const detailsList = el('ul', { className: 'dialog-details' });
    for (const detail of options.details) {
      detailsList.appendChild(el('li', { text: detail }));
    }
    form.appendChild(detailsList);
  }

  const fieldElements = new Map<string, HTMLInputElement | HTMLSelectElement>();
  const radioGroups = new Map<string, HTMLInputElement[]>();
  if (fields.length > 0) {
    const fieldsContainer = el('div', { className: 'dialog-fields' });
    for (const field of fields) {
      const inputId = `${titleId}-field-${field.name}`;
      const type = field.type ?? 'text';
      if (type === 'radio') {
        const group = el('fieldset', { className: 'dialog-radio-group' });
        group.appendChild(el('legend', { className: 'dialog-field-label', text: field.label }));
        const optionsWrap = el('div', { className: 'dialog-radio-options' });
        const inputs: HTMLInputElement[] = [];
        (field.options ?? []).forEach((option, index) => {
          const radioId = `${inputId}-${index}`;
          const input = el('input', {
            id: radioId,
            name: field.name,
            type: 'radio',
            value: option.value,
            checked: field.value === option.value,
          });
          inputs.push(input);
          optionsWrap.appendChild(
            el('label', { className: 'dialog-radio-option', attrs: { for: radioId } }, input, el('span', { text: option.label })),
          );
        });
        radioGroups.set(field.name, inputs);
        group.appendChild(optionsWrap);
        if (field.hint !== undefined && field.hint !== '') {
          group.appendChild(el('p', { className: 'dialog-field-hint', text: field.hint }));
        }
        fieldsContainer.appendChild(group);
        continue;
      }
      if (type === 'checkbox') {
        const input = el('input', {
          id: inputId,
          name: field.name,
          type: 'checkbox',
          checked: field.value === true,
        });
        fieldElements.set(field.name, input);
        const label = el('label', {
          className: 'dialog-field dialog-field-checkbox',
          attrs: { for: inputId },
        });
        label.appendChild(input);
        if (field.color !== undefined) {
          const swatch = el('span', { className: 'dialog-checkbox-swatch', ariaHidden: true });
          swatch.style.backgroundColor = normalizeTagColor(field.color);
          label.appendChild(swatch);
        }
        label.appendChild(el('span', { text: field.label }));
        fieldsContainer.appendChild(label);
        if (field.hint !== undefined && field.hint !== '') {
          fieldsContainer.appendChild(el('p', { className: 'dialog-field-hint', text: field.hint }));
        }
        continue;
      }
      const wrapper = el('div', { className: 'dialog-field-group' });
      wrapper.appendChild(el('label', { className: 'dialog-field-label', attrs: { for: inputId }, text: field.label }));
      if (type === 'select') {
        const select = el('select', { id: inputId, name: field.name, className: 'dialog-input' });
        for (const option of field.options ?? []) {
          select.appendChild(
            el('option', {
              value: option.value,
              text: option.label,
              selected: field.value === option.value,
            }),
          );
        }
        fieldElements.set(field.name, select);
        wrapper.appendChild(select);
      } else if (type === 'color') {
        const input = el('input', {
          id: inputId,
          name: field.name,
          type: 'color',
          className: 'dialog-color-input',
          value: normalizeTagColor(field.value),
        });
        const valueLabel = el('span', {
          className: 'dialog-color-value',
          text: normalizeTagColor(field.value).toUpperCase(),
        });
        fieldElements.set(field.name, input);
        wrapper.appendChild(el('div', { className: 'dialog-color-row' }, input, valueLabel));
        const presets = field.options ?? [];
        if (presets.length > 0) {
          const presetWrap = el('div', {
            className: 'dialog-color-presets',
            role: 'group',
            ariaLabel: `${field.label}预设`,
          });
          const presetButtons: HTMLButtonElement[] = [];
          const syncColor = (): void => {
            const current = input.value.toLowerCase();
            valueLabel.textContent = current.toUpperCase();
            for (const button of presetButtons) {
              const selected = button.getAttribute('data-color') === current;
              button.classList.toggle('is-selected', selected);
              button.setAttribute('aria-pressed', selected ? 'true' : 'false');
            }
          };
          for (const preset of presets) {
            const button = el('button', {
              className: 'dialog-color-preset',
              type: 'button',
              title: preset.label,
              ariaLabel: preset.label,
              ariaPressed: preset.value === input.value,
              attrs: { 'data-color': preset.value.toLowerCase() },
            });
            button.style.backgroundColor = preset.value;
            button.addEventListener('click', () => {
              input.value = preset.value.toLowerCase();
              syncColor();
            });
            presetButtons.push(button);
            presetWrap.appendChild(button);
          }
          input.addEventListener('input', syncColor);
          syncColor();
          wrapper.appendChild(presetWrap);
        }
      } else {
        const input = el('input', {
          id: inputId,
          name: field.name,
          type: 'text',
          className: 'dialog-input',
          value: typeof field.value === 'string' ? field.value : '',
          placeholder: field.placeholder,
        });
        fieldElements.set(field.name, input);
        wrapper.appendChild(input);
      }
      if (field.hint !== undefined && field.hint !== '') {
        wrapper.appendChild(el('p', { className: 'dialog-field-hint', text: field.hint }));
      }
      fieldsContainer.appendChild(wrapper);
    }
    form.appendChild(fieldsContainer);
  }

  const errorBox = el('p', { className: 'dialog-error', role: 'alert', hidden: true });
  form.appendChild(errorBox);

  const cancelButton = el('button', {
    className: 'btn btn-secondary',
    type: 'button',
    text: options.cancelLabel ?? '取消',
  });
  const confirmButton = el('button', {
    className: options.danger === true ? 'btn btn-danger' : 'btn btn-primary',
    type: 'button',
    text: options.confirmLabel,
  });
  const actions = el('div', { className: 'dialog-actions' }, cancelButton, confirmButton);
  form.appendChild(actions);
  dialog.appendChild(form);

  function collectValues(): Record<string, string | boolean> {
    const values: Record<string, string | boolean> = {};
    for (const field of fields) {
      if (field.type === 'radio') {
        const checked = radioGroups.get(field.name)?.find((input) => input.checked);
        if (checked) {
          values[field.name] = checked.value;
        }
        continue;
      }
      const element = fieldElements.get(field.name);
      if (!element) {
        continue;
      }
      if (field.type === 'checkbox') {
        values[field.name] = (element as HTMLInputElement).checked;
      } else {
        values[field.name] = element.value;
      }
    }
    return values;
  }

  function showError(message: string): void {
    errorBox.textContent = message;
    errorBox.hidden = false;
  }

  function clearError(): void {
    errorBox.textContent = '';
    errorBox.hidden = true;
  }

  function focusableElements(): HTMLElement[] {
    const candidates = Array.from(
      dialog.querySelectorAll<HTMLElement>('button, input, select, textarea, [href], [tabindex]'),
    );
    return candidates.filter((element) => isFocusable(element));
  }

  return new Promise((resolve) => {
    let settled = false;
    let busy = false;

    function finish(result: Record<string, string | boolean> | null): void {
      if (settled) {
        return;
      }
      settled = true;
      if (dialog.open) {
        dialog.close();
      }
      dialog.remove();
      resolve(result);
    }

    function requestCancel(): void {
      if (busy) {
        return;
      }
      finish(null);
    }

    async function submit(): Promise<void> {
      if (busy) {
        return;
      }
      clearError();
      const values = collectValues();
      if (!options.onSubmit) {
        finish(values);
        return;
      }
      busy = true;
      cancelButton.disabled = true;
      confirmButton.disabled = true;
      confirmButton.setAttribute('aria-busy', 'true');
      try {
        const result = await options.onSubmit(values);
        busy = false;
        cancelButton.disabled = false;
        confirmButton.disabled = false;
        confirmButton.removeAttribute('aria-busy');
        if (result.close) {
          finish(values);
        } else {
          showError(result.error ?? '操作失败，请检查输入');
        }
      } catch (error) {
        busy = false;
        cancelButton.disabled = false;
        confirmButton.disabled = false;
        confirmButton.removeAttribute('aria-busy');
        const message = error instanceof Error && error.message.trim() !== '' ? error.message : '操作失败，请重试';
        showError(message);
      }
    }

    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      requestCancel();
    });
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) {
        requestCancel();
      }
    });
    dialog.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        requestCancel();
        return;
      }
      if (event.key !== 'Tab') {
        return;
      }
      const focusable = focusableElements();
      if (focusable.length === 0) {
        event.preventDefault();
        return;
      }
      const first = focusable[0] as HTMLElement;
      const last = focusable[focusable.length - 1] as HTMLElement;
      const active = document.activeElement;
      if (event.shiftKey) {
        if (active === first || active === null || !dialog.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || active === null || !dialog.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    });
    cancelButton.addEventListener('click', requestCancel);
    confirmButton.addEventListener('click', () => {
      void submit();
    });

    document.body.appendChild(dialog);
    dialog.showModal();
    cancelButton.focus();
  });
}

export async function showConfirmDialog(options: ConfirmDialogOptions): Promise<boolean> {
  const result = await openFormDialog({
    title: options.title,
    description: options.message,
    details: options.details,
    confirmLabel: options.confirmLabel,
    cancelLabel: options.cancelLabel ?? '取消',
    danger: options.danger ?? false,
  });
  return result !== null;
}
