// FL-96: the pieces every form on the new pages is made of. The message about
// a box sits under that box.
import React from 'react';

export function Err({ id, text }) {
  return text ? <p id={`${id}-err`} className="s-err">{text}</p> : null;
}

// One answer out of a few, as buttons to tap. Real radio buttons underneath,
// so arrow keys and screen readers work as usual.
export function Pick({ legend, name, value, onChange, options, error }) {
  return (
    <fieldset className="s-pick" aria-describedby={error ? `${name}-err` : undefined}>
      <legend>{legend}</legend>
      <div>
        {options.map(([v, label, off]) => (
          <label key={v} className={`s-chip${value === v ? ' is-on' : ''}${off ? ' is-off' : ''}`}><input type="radio" name={name} value={v} checked={value === v} disabled={!!off} onChange={() => onChange(v)} />{label}</label>
        ))}
      </div>
      <Err id={name} text={error} />
    </fieldset>
  );
}

// One box with its name above it. area: a taller box for a few lines.
export function Field({ id, label, optional = false, help, error, area = false, value, onChange, ...rest }) {
  const Box = area ? 'textarea' : 'input';
  const about = [error && `${id}-err`, help && `${id}-help`].filter(Boolean).join(' ') || undefined;
  return (
    <div className={error ? 's-f is-bad' : 's-f'}>
      <label htmlFor={id}>{label}{optional && <> <i>(optional)</i></>}</label>
      <Box id={id} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={error ? 'true' : undefined} aria-describedby={about} {...rest} />
      <Err id={id} text={error} />
      {help && <small id={`${id}-help`}>{help}</small>}
    </div>
  );
}
