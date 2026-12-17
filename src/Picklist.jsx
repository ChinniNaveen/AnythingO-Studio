import * as Select from '@radix-ui/react-select';
import { useId, useMemo } from 'react';
import { readPicklistOptions } from './picklist-options.mjs';

const EMPTY = '__flows_empty_option__';
const encode = (value) => String(value ?? '') === '' ? EMPTY : String(value);
const decode = (value) => value === EMPTY ? '' : value;

// Accessible menu with keyboard navigation, focus management, typeahead and a viewport-aware popup.
export default function Picklist({ value, onChange, children, disabled, className = '', id, title, 'aria-label': ariaLabel, ...props }) {
  const uid = useId();
  const options = useMemo(() => readPicklistOptions(children), [children]);
  const groups = [];
  for (const option of options) {
    const last = groups[groups.length - 1];
    if (!last || last.name !== option.group) groups.push({ name: option.group, options: [option] });
    else last.options.push(option);
  }
  const item = (option, index) => <Select.Item key={`${option.value}-${index}`} value={encode(option.value)} disabled={option.disabled} className="flows-picklist-item" textValue={option.label}>
    <Select.ItemText>{option.label}</Select.ItemText><Select.ItemIndicator className="flows-picklist-check" aria-hidden="true">✓</Select.ItemIndicator>
  </Select.Item>;
  return <Select.Root value={encode(value)} disabled={disabled} onValueChange={(next) => onChange?.({ target: { value: decode(next) }, currentTarget: { value: decode(next) } })}>
    <Select.Trigger id={id} title={title} aria-label={ariaLabel} className={`flows-picklist-trigger ${className}`} {...props}>
      <Select.Value placeholder="Choose…" /><Select.Icon className="flows-picklist-chevron" aria-hidden="true"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="m6 9 6 6 6-6" /></svg></Select.Icon>
    </Select.Trigger>
    <Select.Portal><Select.Content className="flows-picklist-menu" position="popper" sideOffset={6} collisionPadding={10}>
      <Select.ScrollUpButton className="flows-picklist-scroll">⌃</Select.ScrollUpButton>
      <Select.Viewport className="flows-picklist-options">
        {groups.map((group, i) => group.name !== null
          ? <Select.Group key={`${uid}-${i}`}><Select.Label className="flows-picklist-group">{group.name}</Select.Label>{group.options.map(item)}</Select.Group>
          : group.options.map(item))}
      </Select.Viewport>
      <Select.ScrollDownButton className="flows-picklist-scroll">⌄</Select.ScrollDownButton>
    </Select.Content></Select.Portal>
  </Select.Root>;
}