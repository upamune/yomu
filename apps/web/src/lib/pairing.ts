// The same sixteen hex digits travel over the wire, clipboard and QR.
export function compactCode(input: string) {
  return input.normalize("NFKC").replaceAll(/[\s-]/gu, "").toUpperCase();
}

export function formattedCode(input: string) {
  return (
    compactCode(input)
      .match(/.{1,4}/gu)
      ?.join(" ") ?? ""
  );
}

export function completeCode(value: string) {
  return /^[0-9A-F]{16}$/u.test(value);
}

function forwardDelete(event: Event) {
  return (
    event instanceof InputEvent && event.inputType === "deleteContentForward"
  );
}

export function editCode(field: HTMLInputElement, prior: string, event: Event) {
  const { value } = field;
  let caret = field.selectionStart ?? value.length;
  let code = compactCode(value);
  if (
    value.length < prior.length &&
    code === compactCode(prior) &&
    prior[caret] === " "
  ) {
    const forward = forwardDelete(event);
    const index = compactCode(value.slice(0, caret)).length;
    const remove = forward ? index : index - 1;
    code = code.slice(0, remove) + code.slice(remove + 1);
    if (!forward) {
      caret -= 1;
    }
  }
  if (!/^[0-9A-F]{0,16}$/u.test(code)) {
    field.value = prior;
    return;
  }
  const position = formattedCode(value.slice(0, caret)).length;
  field.value = formattedCode(code);
  field.setSelectionRange(position, position);
  return field.value;
}
