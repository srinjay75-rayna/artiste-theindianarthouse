'use client';

import { useEffect, useRef } from 'react';

/**
 * One toggle control for every Artiste™ portal.
 * as="tabs" exposes a tablist; as="choice" exposes a radio group.
 */
export default function SegmentedToggle({
  options = [],
  value,
  onChange,
  label,
  as = 'tabs',
  layout = 'pill',
  disabled = false,
  className = '',
}) {
  const groupRef = useRef(null);
  const isTabs = as === 'tabs';

  // On narrow screens the row scrolls; keep the chosen option visible.
  useEffect(() => {
    const group = groupRef.current;
    const chosen = group?.querySelector('[data-selected="true"]');
    if (!chosen || group.scrollWidth <= group.clientWidth) return;
    group.scrollLeft = chosen.offsetLeft - (group.clientWidth - chosen.offsetWidth) / 2;
  }, [value]);

  function onKeyDown(event) {
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
    if (!step && event.key !== 'Home' && event.key !== 'End') return;
    event.preventDefault();
    const enabled = options.filter((option) => !option.disabled);
    if (!enabled.length) return;
    const current = enabled.findIndex((option) => option.value === value);
    const next = event.key === 'Home' ? 0
      : event.key === 'End' ? enabled.length - 1
        : (current + step + enabled.length) % enabled.length;
    onChange?.(enabled[next].value);
    const index = options.indexOf(enabled[next]);
    groupRef.current?.querySelectorAll('button')[index]?.focus();
  }

  return (
    <div
      ref={groupRef}
      role={isTabs ? 'tablist' : 'radiogroup'}
      aria-label={label}
      onKeyDown={onKeyDown}
      className={`seg ${layout === 'grid' ? 'seg--grid' : layout === 'fill' ? 'seg--fill' : ''} ${className}`}
    >
      {options.map((option, index) => {
        const selected = option.value === value;
        const nothingSelected = !options.some((entry) => entry.value === value);
        const Icon = option.icon;
        return (
          <button
            key={option.value}
            type="button"
            role={isTabs ? 'tab' : 'radio'}
            aria-selected={isTabs ? selected : undefined}
            aria-checked={isTabs ? undefined : selected}
            tabIndex={selected || (nothingSelected && index === 0) ? 0 : -1}
            disabled={disabled || option.disabled}
            data-selected={selected}
            onClick={() => onChange?.(option.value)}
            className="seg-option"
          >
            {Icon && <Icon size={15} aria-hidden="true" />}
            <span>{option.label}</span>
            {option.count !== undefined && option.count !== null && <span className="seg-count">{option.count}</span>}
          </button>
        );
      })}
    </div>
  );
}
