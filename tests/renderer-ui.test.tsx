// @vitest-environment jsdom
import { act, useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Button, Checkbox, Dialog, SelectField } from '../apps/desktop/src/renderer/ui';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../apps/desktop/src/renderer/components/ui/dropdown-menu';

let container: HTMLDivElement;
let root: Root;
let scrollIntoViewDescriptor: PropertyDescriptor | undefined;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // JSDOM does not implement geometry observers or scrolling. The controls still
  // perform their real focus, keyboard, portal and form-event handling.
  vi.stubGlobal('ResizeObserver', class {
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  scrollIntoViewDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollIntoView');
  Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { configurable: true, value: vi.fn() });
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  // Radix restores focus in a queued task when a focus scope unmounts.
  await flushFocus();
  container.remove();
  if (scrollIntoViewDescriptor) Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', scrollIntoViewDescriptor);
  else Reflect.deleteProperty(HTMLElement.prototype, 'scrollIntoView');
  vi.unstubAllGlobals();
});

async function render(children: ReactNode) {
  await act(async () => root.render(children));
}

async function flushFocus() {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 0)); });
}

async function press(target: Element, key: string) {
  await act(async () => {
    target.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
  });
  await flushFocus();
}

function getElement(selector: string): HTMLElement {
  const element = document.querySelector<HTMLElement>(selector);
  expect(element, `Missing element: ${selector}`).not.toBeNull();
  return element!;
}

const instruments = [
  { value: 'piano', label: 'Piano' },
  { value: 'drums', label: 'Drums', disabled: true },
  { value: 'strings', label: 'Strings' },
];

function InstrumentSelect({ onChange }: { onChange: (value: string) => void }) {
  const [value, setValue] = useState('piano');
  return <SelectField aria-label="Instrument" value={value} options={instruments} onValueChange={next => { setValue(next); onChange(next); }} />;
}

it('opens a select from the keyboard and skips disabled options before selecting', async () => {
  const onChange = vi.fn();
  const onSubmit = vi.fn();
  await render(<form onSubmit={event => { event.preventDefault(); onSubmit(); }}><InstrumentSelect onChange={onChange} /></form>);
  const trigger = getElement('[role="combobox"][aria-label="Instrument"]');
  await act(async () => trigger.focus());

  await press(trigger, 'ArrowDown');
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
  expect(document.querySelector('[role="listbox"]')).not.toBeNull();
  expect(document.activeElement?.textContent).toBe('Piano');
  expect(getElement('[role="option"][aria-disabled="true"]').textContent).toBe('Drums');

  await press(document.activeElement!, 'ArrowDown');
  expect(document.activeElement?.textContent).toBe('Strings');
  expect(onChange).not.toHaveBeenCalled();
  await press(document.activeElement!, 'Enter');

  expect(onChange).toHaveBeenCalledExactlyOnceWith('strings');
  expect(trigger.textContent).toBe('Strings');
  expect(trigger.getAttribute('title')).toBe('Strings');
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.querySelector('[role="listbox"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
  expect(onSubmit).not.toHaveBeenCalled();
});

it('does not select a disabled option when it receives click or keyboard events', async () => {
  const onChange = vi.fn();
  await render(<InstrumentSelect onChange={onChange} />);
  const trigger = getElement('[role="combobox"]');
  await press(trigger, 'Enter');
  const disabled = getElement('[role="option"][aria-disabled="true"]');

  await act(async () => disabled.click());
  await press(disabled, 'Enter');

  expect(onChange).not.toHaveBeenCalled();
  expect(trigger.textContent).toBe('Piano');
  expect(trigger.getAttribute('aria-expanded')).toBe('true');
});

it('allows selecting the empty value used to inherit the current profile', async () => {
  const onChange = vi.fn();
  function ProfileSelect() {
    const [value, setValue] = useState('reviewer');
    return <SelectField aria-label="Reviewer profile" value={value} onValueChange={next => { setValue(next); onChange(next); }} options={[
      { value: '', label: 'Use this profile' },
      { value: 'reviewer', label: 'Review model' },
    ]} />;
  }
  await render(<ProfileSelect />);
  const trigger = getElement('[role="combobox"]');
  await press(trigger, 'ArrowDown');
  await press(document.activeElement!, 'Home');
  expect(document.activeElement?.textContent).toBe('Use this profile');
  await press(document.activeElement!, 'Enter');

  expect(onChange).toHaveBeenCalledExactlyOnceWith('');
  expect(trigger.textContent).toBe('Use this profile');
  expect(document.querySelector('[role="listbox"]')).toBeNull();
});

it('closes a dialog select before its dialog on Escape and restores each invoking focus', async () => {
  const onClose = vi.fn();
  function DialogWithSelect() {
    const [open, setOpen] = useState(false);
    return <><Button onClick={() => setOpen(true)}>Open settings</Button>{open ? <Dialog title="Settings" onClose={() => { onClose(); setOpen(false); }}><InstrumentSelect onChange={vi.fn()} /></Dialog> : null}</>;
  }
  await render(<DialogWithSelect />);
  const opener = getElement('button');
  await act(async () => { opener.focus(); opener.click(); });
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  const trigger = getElement('[role="combobox"]');
  await act(async () => trigger.focus());
  await press(trigger, 'ArrowDown');
  expect(document.querySelector('[role="listbox"]')).not.toBeNull();

  await press(document.activeElement!, 'Escape');

  expect(document.querySelector('[role="listbox"]')).toBeNull();
  expect(document.querySelector('[role="dialog"]')).not.toBeNull();
  expect(onClose).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(trigger);

  await press(trigger, 'Escape');

  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(document.activeElement).toBe(opener);
});

it('toggles a checkbox through its label without submitting its form', async () => {
  const onChange = vi.fn();
  const onSubmit = vi.fn();
  function CheckboxForm() {
    const [checked, setChecked] = useState(false);
    return <form onSubmit={event => { event.preventDefault(); onSubmit(); }}><label><Checkbox aria-label="Remember key" checked={checked} onCheckedChange={next => { setChecked(next); onChange(next); }} />Remember key</label><Button type="submit">Save</Button></form>;
  }
  await render(<CheckboxForm />);
  const checkbox = getElement('[role="checkbox"]');
  expect(checkbox.getAttribute('aria-checked')).toBe('false');
  await act(async () => getElement('label').click());
  expect(checkbox.getAttribute('aria-checked')).toBe('true');
  expect(onChange).toHaveBeenNthCalledWith(1, true);

  await act(async () => checkbox.click());
  expect(checkbox.getAttribute('aria-checked')).toBe('false');
  expect(onChange).toHaveBeenNthCalledWith(2, false);
  expect(onSubmit).not.toHaveBeenCalled();

  await act(async () => getElement('button[type="submit"]').click());
  expect(onSubmit).toHaveBeenCalledTimes(1);
});

it('returns focus to the library menu trigger after closing a dialog opened by its menu action', async () => {
  function LibraryMenu() {
    const [open, setOpen] = useState(false);
    return <><DropdownMenu><DropdownMenuTrigger asChild><Button aria-label="Library menu">Library menu</Button></DropdownMenuTrigger><DropdownMenuContent><DropdownMenuItem onSelect={() => setOpen(true)}>Settings</DropdownMenuItem></DropdownMenuContent></DropdownMenu>{open ? <Dialog title="Settings" onClose={() => setOpen(false)}><p>Workspace settings</p></Dialog> : null}</>;
  }
  await render(<LibraryMenu />);
  const trigger = getElement('button[aria-label="Library menu"]');
  await act(async () => trigger.focus());
  await press(trigger, 'Enter');
  const item = getElement('[role="menuitem"]');
  expect(document.activeElement).toBe(item);
  await press(item, 'Enter');
  const dialog = getElement('[role="dialog"]');
  expect(document.querySelector('[role="menu"]')).toBeNull();
  expect(dialog.contains(document.activeElement)).toBe(true);

  await press(document.activeElement!, 'Escape');

  expect(document.querySelector('[role="dialog"]')).toBeNull();
  expect(document.activeElement).toBe(trigger);
});

it('prevents Escape and close-button dismissal during an in-flight dialog action', async () => {
  const onClose = vi.fn();
  await render(<Dialog title="Creating" closeDisabled onClose={onClose}><p>Saving the new project</p></Dialog>);
  await press(document.activeElement!, 'Escape');
  await act(async () => getElement('[aria-label="Close / 关闭"]').click());
  expect(onClose).not.toHaveBeenCalled();
  expect(document.querySelector('[role=dialog]')).not.toBeNull();
});

it('keeps the modal heading outside the scroll body and supports an independent settings layout', async () => {
  await render(<Dialog title="Export score" error="The destination is unavailable" onClose={vi.fn()}>
    <form><Button type="submit">Export</Button></form>
  </Dialog>);
  const heading = getElement('[role="dialog"] > header');
  const body = getElement('[role="dialog"] > [data-slot="dialog-body"]');
  expect(heading.textContent).toBe('Export score');
  expect(body.classList.contains('om-dialog-body-scroll')).toBe(true);
  expect(body.querySelector('[role="alert"]')?.textContent).toBe('The destination is unavailable');
  expect(body.querySelector('form button')?.textContent).toBe('Export');

  await render(<Dialog title="Settings" bodyClassName="custom-settings-body" scrollBody={false} onClose={vi.fn()}>
    <div>Settings sections</div>
  </Dialog>);
  expect(body.classList.contains('om-dialog-body-scroll')).toBe(false);
  expect(body.classList.contains('custom-settings-body')).toBe(true);
  expect(body.textContent).toBe('Settings sections');
});

it('returns focus to the main content when a dialog trigger disappears during navigation', async () => {
  function NavigationDialog() {
    const [open, setOpen] = useState(false);
    return <><main id="main-content" tabIndex={-1}>New project</main>{!open ? <Button onClick={() => setOpen(true)}>Create</Button> : <Dialog title="Create" onClose={() => setOpen(false)}><p>Details</p></Dialog>}</>;
  }
  await render(<NavigationDialog />);
  const trigger = getElement('button');
  await act(async () => { trigger.focus(); trigger.click(); });
  await press(document.activeElement!, 'Escape');
  expect(document.activeElement?.id).toBe('main-content');
});
