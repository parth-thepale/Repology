/**
 * Batch 2C Shared Hub Filter-Control Primitives.
 * Schema-agnostic detached form controls with zero hardcoded page filters,
 * zero duplicated backend validation logic, and zero automatic fetching.
 */

let nextControlUid = 0;

function makeUid(prefix) {
  nextControlUid += 1;
  return `${prefix}-${nextControlUid}`;
}

/**
 * Creates an accessible search/text input field with clear trigger and optional UX hint slot.
 * Returns a detached wrapper and control API.
 * @param {object} [props]
 * @param {object} [options]
 * @param {AbortSignal} [options.signal]
 */
export function createHubSearchInput(
  {
    id,
    name = 'q',
    label = 'Search',
    placeholder = 'Search public repositories or keywords...',
    value = '',
    hint = '',
    disabled = false,
    onInput,
    onClear,
  } = {},
  { signal } = {}
) {
  const inputId = id || makeUid('hub-input');
  const hintId = `${inputId}-hint`;

  const field = document.createElement('div');
  field.className = 'hub-field hub-field--search';

  const labelEl = document.createElement('label');
  labelEl.className = 'hub-field-label';
  labelEl.htmlFor = inputId;
  labelEl.textContent = label;

  const box = document.createElement('div');
  box.className = 'hub-search-box';

  const input = document.createElement('input');
  input.id = inputId;
  input.name = name;
  input.type = 'search';
  input.className = 'hub-search-input';
  input.placeholder = placeholder;
  input.value = String(value ?? '');
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.disabled = Boolean(disabled);

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'hub-input-clear';
  clearBtn.setAttribute('aria-label', `Clear ${label}`);
  clearBtn.textContent = '✕';
  clearBtn.hidden = !input.value || Boolean(disabled);

  const hintEl = document.createElement('p');
  hintEl.id = hintId;
  hintEl.className = 'hub-field-hint';

  const syncClearState = () => {
    clearBtn.hidden = !input.value || input.disabled;
  };

  const setHint = (nextHint = '') => {
    const clean = typeof nextHint === 'string' ? nextHint.trim() : '';
    hintEl.textContent = clean;
    hintEl.hidden = !clean;
    if (clean) {
      input.setAttribute('aria-invalid', 'true');
      input.setAttribute('aria-describedby', hintId);
    } else {
      input.removeAttribute('aria-invalid');
      input.removeAttribute('aria-describedby');
    }
  };

  setHint(hint);

  const localAbort = new AbortController();
  let destroyed = false;
  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    localAbort.abort();
  };

  if (signal) {
    if (signal.aborted) destroy();
    else signal.addEventListener('abort', destroy, { once: true, signal: localAbort.signal });
  }

  input.addEventListener(
    'input',
    () => {
      syncClearState();
      if (typeof onInput === 'function') {
        onInput(input.value, name);
      }
    },
    { signal: localAbort.signal }
  );

  clearBtn.addEventListener(
    'click',
    () => {
      input.value = '';
      syncClearState();
      setHint('');
      input.focus();
      if (typeof onClear === 'function') {
        onClear(name);
      } else if (typeof onInput === 'function') {
        onInput('', name);
      }
    },
    { signal: localAbort.signal }
  );

  box.append(input, clearBtn);
  field.append(labelEl, box, hintEl);

  return {
    element: field,
    input,
    name,
    getValue: () => input.value,
    setValue: (nextVal) => {
      input.value = String(nextVal ?? '');
      syncClearState();
    },
    setHint,
    setDisabled: (nextDisabled) => {
      input.disabled = Boolean(nextDisabled);
      syncClearState();
    },
    destroy,
  };
}

/**
 * Creates a labeled native `<select>` filter control (detached element).
 * Compatible with `main.js` Escape suppression when a `<select>` element has focus.
 * @param {object} [props]
 * @param {object} [options]
 * @param {AbortSignal} [options.signal]
 */
export function createHubSelectControl(
  { id, name = 'filter', label = 'Filter', value = '', options = [], disabled = false, onChange } = {},
  { signal } = {}
) {
  const selectId = id || makeUid(`hub-select-${name}`);

  const field = document.createElement('div');
  field.className = 'hub-field';

  const labelEl = document.createElement('label');
  labelEl.className = 'hub-field-label';
  labelEl.htmlFor = selectId;
  labelEl.textContent = label;

  const select = document.createElement('select');
  select.id = selectId;
  select.name = name;
  select.className = 'hub-select';
  select.disabled = Boolean(disabled);

  for (const opt of Array.isArray(options) ? options : []) {
    const optVal = typeof opt === 'object' && opt !== null ? String(opt.value ?? '') : String(opt);
    const optLabel = typeof opt === 'object' && opt !== null ? String(opt.label ?? optVal) : String(opt);
    const optionEl = document.createElement('option');
    optionEl.value = optVal;
    optionEl.textContent = optLabel;
    select.appendChild(optionEl);
  }

  select.value = String(value ?? '');

  const localAbort = new AbortController();
  let destroyed = false;
  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    localAbort.abort();
  };

  if (signal) {
    if (signal.aborted) destroy();
    else signal.addEventListener('abort', destroy, { once: true, signal: localAbort.signal });
  }

  select.addEventListener(
    'change',
    () => {
      if (typeof onChange === 'function') {
        onChange(select.value, name);
      }
    },
    { signal: localAbort.signal }
  );

  field.append(labelEl, select);

  return {
    element: field,
    select,
    name,
    getValue: () => select.value,
    setValue: (nextVal) => {
      select.value = String(nextVal ?? '');
    },
    setDisabled: (nextDisabled) => {
      select.disabled = Boolean(nextDisabled);
    },
    destroy,
  };
}

/**
 * Creates a labeled boolean checkbox toggle control (detached element).
 * @param {object} [props]
 * @param {object} [options]
 * @param {AbortSignal} [options.signal]
 */
export function createHubToggleControl(
  { id, name = 'toggle', label = 'Toggle', checked = false, disabled = false, onChange } = {},
  { signal } = {}
) {
  const toggleId = id || makeUid(`hub-toggle-${name}`);

  const field = document.createElement('div');
  field.className = 'hub-field';

  const spacerLabel = document.createElement('span');
  spacerLabel.className = 'hub-field-label';
  spacerLabel.textContent = 'OPTION';
  spacerLabel.setAttribute('aria-hidden', 'true');

  const wrap = document.createElement('label');
  wrap.className = 'hub-toggle';
  wrap.htmlFor = toggleId;

  const input = document.createElement('input');
  input.id = toggleId;
  input.name = name;
  input.type = 'checkbox';
  input.className = 'hub-toggle-input';
  input.checked = Boolean(checked);
  input.disabled = Boolean(disabled);

  const text = document.createElement('span');
  text.textContent = label;

  const localAbort = new AbortController();
  let destroyed = false;
  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    localAbort.abort();
  };

  if (signal) {
    if (signal.aborted) destroy();
    else signal.addEventListener('abort', destroy, { once: true, signal: localAbort.signal });
  }

  input.addEventListener(
    'change',
    () => {
      if (typeof onChange === 'function') {
        onChange(input.checked, name);
      }
    },
    { signal: localAbort.signal }
  );

  wrap.append(input, text);
  field.append(spacerLabel, wrap);

  return {
    element: field,
    input,
    name,
    getChecked: () => input.checked,
    setChecked: (nextChecked) => {
      input.checked = Boolean(nextChecked);
    },
    setDisabled: (nextDisabled) => {
      input.disabled = Boolean(nextDisabled);
    },
    destroy,
  };
}

/**
 * Creates a removable active-filter chip bar (detached element).
 * @param {object} [props]
 * @param {object} [options]
 * @param {AbortSignal} [options.signal]
 */
export function createActiveFilterChips(
  { chips = [], onRemove, onClearAll, disabled = false } = {},
  { signal } = {}
) {
  const container = document.createElement('div');
  container.className = 'hub-active-chips';
  container.setAttribute('role', 'region');
  container.setAttribute('aria-label', 'Active filters');

  const localAbort = new AbortController();
  let destroyed = false;
  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    localAbort.abort();
  };

  if (signal) {
    if (signal.aborted) destroy();
    else signal.addEventListener('abort', destroy, { once: true, signal: localAbort.signal });
  }

  const list = Array.isArray(chips) ? chips.filter((c) => c && c.key) : [];
  container.hidden = list.length === 0;

  for (const chip of list) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'hub-filter-chip';
    btn.dataset.filterChip = chip.key;
    btn.disabled = Boolean(disabled);
    const labelText = String(chip.label || chip.key);
    const valText = String(chip.value ?? '');
    btn.setAttribute('aria-label', `Remove filter ${labelText}: ${valText}`);
    btn.textContent = `${labelText}: ${valText} ✕`;
    btn.addEventListener(
      'click',
      () => {
        if (typeof onRemove === 'function') {
          onRemove(chip.key);
        }
      },
      { signal: localAbort.signal }
    );
    container.appendChild(btn);
  }

  if (list.length > 0 && typeof onClearAll === 'function') {
    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'btn btn-secondary btn-sm';
    clearBtn.disabled = Boolean(disabled);
    clearBtn.textContent = 'Clear filters';
    clearBtn.addEventListener('click', onClearAll, { signal: localAbort.signal });
    container.appendChild(clearBtn);
  }

  return { element: container, destroy };
}

/**
 * Creates a schema-agnostic `<form role="search">` filter bar (detached element).
 * Submits strictly on explicit user form submit; never performs network fetches itself.
 * @param {object} [props]
 */
export function createHubFilterBar({
  id,
  ariaLabel = 'Hub filters',
  search = null,
  controls = [],
  activeChips = [],
  submitLabel = 'Search',
  resetLabel = 'Reset',
  moreLabel = 'More filters',
  moreOpenByDefault = false,
  isBusy = false,
  onSubmit,
  onControlChange,
  onChipRemove,
  onReset,
} = {}) {
  const barAbort = new AbortController();
  let chipsHandle = null;
  let destroyed = false;

  const form = document.createElement('form');
  form.className = 'hub-filter-bar';
  form.noValidate = true;
  form.setAttribute('role', 'search');
  form.setAttribute('aria-label', ariaLabel);
  if (id) form.id = id;

  const fieldRegistry = new Map();

  const primaryRow = document.createElement('div');
  primaryRow.className = 'hub-filter-primary';

  const getValues = () => {
    const out = {};
    for (const [name, handle] of fieldRegistry.entries()) {
      out[name] = typeof handle.getChecked === 'function' ? handle.getChecked() : handle.getValue();
    }
    return out;
  };

  if (search) {
    const searchHandle = createHubSearchInput(
      {
        ...search,
        disabled: Boolean(isBusy || search.disabled),
        onInput: (val, fieldName) => {
          search.onInput?.(val, fieldName);
        },
        onClear: (fieldName) => {
          search.onClear?.(fieldName);
          onControlChange?.(fieldName, '', getValues());
        },
      },
      { signal: barAbort.signal }
    );
    fieldRegistry.set(searchHandle.name, searchHandle);
    primaryRow.appendChild(searchHandle.element);
  }

  const actionsWrap = document.createElement('div');
  actionsWrap.className = 'hub-filter-actions';

  const submitBtn = document.createElement('button');
  submitBtn.type = 'submit';
  submitBtn.className = 'btn btn-primary';
  submitBtn.textContent = submitLabel;
  submitBtn.disabled = Boolean(isBusy);
  actionsWrap.appendChild(submitBtn);

  let resetBtn = null;
  if (typeof onReset === 'function') {
    resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'btn btn-secondary';
    resetBtn.textContent = resetLabel;
    resetBtn.disabled = Boolean(isBusy);
    resetBtn.addEventListener('click', () => onReset(), { signal: barAbort.signal });
    actionsWrap.appendChild(resetBtn);
  }

  primaryRow.appendChild(actionsWrap);
  form.appendChild(primaryRow);

  let moreDetails = null;
  let moreSummaryText = null;
  if (Array.isArray(controls) && controls.length > 0) {
    const primaryControls = controls.filter((ctrl) => ctrl && ctrl.name && !ctrl.secondary);
    const secondaryControls = controls.filter((ctrl) => ctrl && ctrl.name && ctrl.secondary);

    const buildControlHandle = (ctrl) => {
      if (ctrl.type === 'toggle') {
        return createHubToggleControl(
          {
            ...ctrl,
            disabled: Boolean(isBusy || ctrl.disabled),
            onChange: (checked, fieldName) => {
              ctrl.onChange?.(checked, fieldName);
              onControlChange?.(fieldName, checked, getValues());
            },
          },
          { signal: barAbort.signal }
        );
      }
      if (ctrl.type === 'text' || ctrl.type === 'search') {
        return createHubSearchInput(
          {
            ...ctrl,
            disabled: Boolean(isBusy || ctrl.disabled),
            onInput: (val, fieldName) => {
              ctrl.onInput?.(val, fieldName);
              onControlChange?.(fieldName, val, getValues());
            },
            onClear: (fieldName) => {
              ctrl.onClear?.(fieldName);
              onControlChange?.(fieldName, '', getValues());
            },
          },
          { signal: barAbort.signal }
        );
      }
      return createHubSelectControl(
        {
          ...ctrl,
          disabled: Boolean(isBusy || ctrl.disabled),
          onChange: (val, fieldName) => {
            ctrl.onChange?.(val, fieldName);
            onControlChange?.(fieldName, val, getValues());
          },
        },
        { signal: barAbort.signal }
      );
    };

    if (primaryControls.length > 0) {
      const controlsGrid = document.createElement('div');
      controlsGrid.className = 'hub-filter-controls';
      for (const ctrl of primaryControls) {
        const handle = buildControlHandle(ctrl);
        if (handle) {
          fieldRegistry.set(handle.name, handle);
          controlsGrid.appendChild(handle.element);
        }
      }
      if (controlsGrid.childNodes.length > 0) {
        form.appendChild(controlsGrid);
      }
    }

    if (secondaryControls.length > 0) {
      moreDetails = document.createElement('details');
      moreDetails.className = 'hub-filters-more';
      if (moreOpenByDefault) {
        moreDetails.open = true;
      }
      const summary = document.createElement('summary');
      summary.className = 'hub-filters-more-summary';
      moreSummaryText = document.createElement('span');
      moreSummaryText.textContent = moreLabel;
      const hintBadge = document.createElement('span');
      hintBadge.className = 'badge-tag';
      hintBadge.textContent = `${secondaryControls.length} options`;
      summary.append(moreSummaryText, hintBadge);
      moreDetails.appendChild(summary);

      const extraGrid = document.createElement('div');
      extraGrid.className = 'hub-filter-controls hub-filters-more-grid';
      for (const ctrl of secondaryControls) {
        const handle = buildControlHandle(ctrl);
        if (handle) {
          fieldRegistry.set(handle.name, handle);
          extraGrid.appendChild(handle.element);
        }
      }
      moreDetails.appendChild(extraGrid);
      form.appendChild(moreDetails);
    }
  }

  const chipsHost = document.createElement('div');
  form.appendChild(chipsHost);

  const setActiveChips = (nextChips = []) => {
    if (chipsHandle) {
      chipsHandle.destroy();
      chipsHandle = null;
    }
    chipsHandle = createActiveFilterChips(
      {
        chips: nextChips,
        disabled: Boolean(form.dataset.busy === 'true'),
        onRemove: onChipRemove,
        onClearAll: onReset,
      },
      { signal: barAbort.signal }
    );
    chipsHost.replaceChildren(chipsHandle.element);
  };

  form.dataset.busy = isBusy ? 'true' : 'false';
  setActiveChips(activeChips);

  form.addEventListener(
    'submit',
    (e) => {
      e.preventDefault();
      if (form.dataset.busy === 'true') return;
      if (typeof onSubmit === 'function') {
        onSubmit(getValues());
      }
    },
    { signal: barAbort.signal }
  );

  const setValues = (nextValues = {}) => {
    if (!nextValues || typeof nextValues !== 'object') return;
    for (const [name, handle] of fieldRegistry.entries()) {
      if (!(name in nextValues)) continue;
      if (typeof handle.setChecked === 'function') {
        handle.setChecked(nextValues[name]);
      } else if (typeof handle.setValue === 'function') {
        handle.setValue(nextValues[name]);
      }
    }
  };

  const setHints = (hints = {}) => {
    for (const [name, handle] of fieldRegistry.entries()) {
      if (typeof handle.setHint === 'function') {
        handle.setHint(hints && typeof hints[name] === 'string' ? hints[name] : '');
      }
    }
  };

  const setBusy = (nextBusy) => {
    const busy = Boolean(nextBusy);
    form.dataset.busy = busy ? 'true' : 'false';
    submitBtn.disabled = busy;
    if (resetBtn) resetBtn.disabled = busy;
    for (const handle of fieldRegistry.values()) {
      handle.setDisabled?.(busy);
    }
    for (const btn of chipsHost.querySelectorAll('button')) {
      btn.disabled = busy;
    }
  };

  const destroy = () => {
    if (destroyed) return;
    destroyed = true;
    if (chipsHandle) {
      chipsHandle.destroy();
      chipsHandle = null;
    }
    barAbort.abort();
  };

  const setMoreOpen = (open) => {
    if (moreDetails) {
      moreDetails.open = Boolean(open);
    }
  };

  return {
    element: form,
    getValues,
    setValues,
    setHints,
    setBusy,
    setActiveChips,
    setMoreOpen,
    destroy,
  };
}
