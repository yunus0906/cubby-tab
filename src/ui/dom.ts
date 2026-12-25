export type Child = Node | string | number | null | undefined | false;

type EventHandlerMap = Partial<{
  [K in keyof HTMLElementEventMap]: (event: HTMLElementEventMap[K]) => void;
}>;

export interface ElProps {
  className?: string;
  text?: string;
  title?: string;
  id?: string;
  type?: string;
  name?: string;
  value?: string;
  placeholder?: string;
  role?: string;
  ariaLabel?: string;
  ariaPressed?: boolean;
  ariaExpanded?: boolean;
  ariaHidden?: boolean;
  disabled?: boolean;
  checked?: boolean;
  selected?: boolean;
  hidden?: boolean;
  attrs?: Record<string, string | boolean | null | undefined>;
  on?: EventHandlerMap;
}

function isNode(value: Child): value is Node {
  return typeof value === 'object' && value !== null && 'nodeType' in value;
}

export function appendChildren(parent: Node, children: readonly Child[]): void {
  for (const child of children) {
    if (child === null || child === undefined || child === false) {
      continue;
    }
    if (isNode(child)) {
      parent.appendChild(child);
    } else {
      parent.appendChild(document.createTextNode(String(child)));
    }
  }
}

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElProps = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (props.className !== undefined) {
    element.className = props.className;
  }
  if (props.id !== undefined) {
    element.id = props.id;
  }
  if (props.title !== undefined) {
    element.title = props.title;
  }
  if (props.text !== undefined) {
    element.textContent = props.text;
  }
  if (props.role !== undefined) {
    element.setAttribute('role', props.role);
  }
  if (props.ariaLabel !== undefined) {
    element.setAttribute('aria-label', props.ariaLabel);
  }
  if (props.ariaPressed !== undefined) {
    element.setAttribute('aria-pressed', props.ariaPressed ? 'true' : 'false');
  }
  if (props.ariaExpanded !== undefined) {
    element.setAttribute('aria-expanded', props.ariaExpanded ? 'true' : 'false');
  }
  if (props.ariaHidden !== undefined) {
    element.setAttribute('aria-hidden', props.ariaHidden ? 'true' : 'false');
  }
  if (props.disabled !== undefined && 'disabled' in element) {
    element.disabled = props.disabled;
  }
  if (props.checked !== undefined && 'checked' in element) {
    element.checked = props.checked;
  }
  if (props.selected !== undefined && 'selected' in element) {
    element.selected = props.selected;
  }
  if (props.hidden !== undefined) {
    element.hidden = props.hidden;
  }
  if (props.name !== undefined && 'name' in element) {
    element.name = props.name;
  }
  if (props.type !== undefined) {
    element.setAttribute('type', props.type);
  }
  if (props.value !== undefined && 'value' in element) {
    element.value = props.value;
  }
  if (props.placeholder !== undefined && 'placeholder' in element) {
    element.placeholder = props.placeholder;
  }
  if (props.attrs) {
    for (const [name, value] of Object.entries(props.attrs)) {
      if (value === undefined || value === null || value === false) {
        continue;
      }
      if (/^on/i.test(name) || name.toLowerCase() === 'srcdoc') {
        continue;
      }
      element.setAttribute(name, value === true ? '' : value);
    }
  }
  if (props.on) {
    for (const key of Object.keys(props.on) as Array<keyof HTMLElementEventMap>) {
      const handler = props.on[key];
      if (handler) {
        element.addEventListener(key, handler as EventListener);
      }
    }
  }
  appendChildren(element, children);
  return element;
}

export function query<T extends Element = HTMLElement>(selector: string, root: ParentNode = document): T | null {
  return root.querySelector<T>(selector);
}

export function requireQuery<T extends Element = HTMLElement>(
  selector: string,
  root: ParentNode = document,
): T {
  const node = root.querySelector<T>(selector);
  if (!node) {
    throw new Error(`Missing required element: ${selector}`);
  }
  return node;
}

export function clear(node: Element): void {
  node.replaceChildren();
}
