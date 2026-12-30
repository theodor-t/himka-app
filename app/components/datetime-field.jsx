"use client";

import { useRef, useState } from "react";

function displayValue(value) {
  const match = String(value || "").match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  return match
    ? `${match[3]}.${match[2]}.${match[1]} ${match[4]}:${match[5]}`
    : "Выберите дату и время";
}

export default function DatetimeField({ name, defaultValue, required = false }) {
  const inputRef = useRef(null);
  const [value, setValue] = useState(defaultValue || "");

  const openPicker = () => {
    const input = inputRef.current;
    if (!input) return;
    if (typeof input.showPicker === "function") input.showPicker();
    else input.click();
  };

  return (
    <div className="datetime-control">
      <input
        ref={inputRef}
        className="datetime-native"
        name={name}
        type="datetime-local"
        defaultValue={defaultValue}
        required={required}
        tabIndex={-1}
        onChange={(event) => setValue(event.target.value)}
      />
      <button type="button" className="datetime-display" onClick={openPicker}>
        <span>{displayValue(value)}</span>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <rect x="3.5" y="5" width="17" height="16" rx="2.5" />
          <path d="M8 3.5v3M16 3.5v3M3.5 9.5h17" />
        </svg>
      </button>
    </div>
  );
}
