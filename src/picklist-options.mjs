import React from 'react';

// Preserve the existing option values, groups, disabled items and labels.
export function readPicklistOptions(children) {
  const result = [];
  function visit(items, group = null) {
    React.Children.forEach(items, (child) => {
      if (!React.isValidElement(child)) return;
      if (child.type === React.Fragment) return visit(child.props.children, group);
      if (child.type === 'optgroup') return visit(child.props.children, String(child.props.label || ''));
      if (child.type !== 'option') return;
      const label = React.Children.toArray(child.props.children).filter((part) => typeof part === 'string' || typeof part === 'number').join('');
      const value = String(child.props.value ?? label);
      result.push({ value, label, disabled: !!child.props.disabled, group });
    });
  }
  visit(children);
  return result;
}