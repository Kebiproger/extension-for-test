/* Serialized into the isolated world. Keep this function self-contained. */
async function pageTask(operation, expected, answers) {
  try {
    if (!/^https?:$/.test(location.protocol)) throw new Error('Открой обычную HTTP/HTTPS страницу теста.');
    if (location.hostname !== 'coursera.org' && !location.hostname.endsWith('.coursera.org')) throw new Error('Открой тест любого курса Coursera.');
    const normalize = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
    // Order-independent comparison of questions. Object key order is not compared: a copy that crossed the extension
    // transport can come back with its keys sorted. Only id, text, multiple, kind and option id/text count.
    const canonOptions = (options) => (Array.isArray(options) ? options.map((o) => [o?.id, o?.text]) : null);
    // `kind` (0.7.0): 'text' is a single-line field; a list without `kind` (0.6.2) counts as choice.
    const kindOf = (q) => (q?.kind === 'text' ? 'text' : 'choice');
    const canonQuestion = (q) => [q?.id, q?.text, q?.multiple === true, canonOptions(q?.options), kindOf(q)];
    const canonList = (list) => JSON.stringify(Array.isArray(list) ? list.map(canonQuestion) : null);
    const visible = (el) => Boolean(el && el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden');
    const selector = 'input[type="radio"], input[type="checkbox"], [role="radio"], [role="checkbox"]';
    const kind = (el) => el.matches('input') ? el.type : el.getAttribute('role');
    // Text answers (0.7.0): a single-line input is the answer field. Other input types, textarea and rich editors are not.
    const TEXT_TYPES = ['text', 'number', 'tel', 'search'];
    const textFieldsOnPage = () => Array.from(document.querySelectorAll('input')).filter((el) => TEXT_TYPES.includes(el.type) && visible(el));
    const editable = (el) => el.isConnected && !el.disabled && !el.readOnly && el.getAttribute('aria-readonly') !== 'true' && el.getAttribute('aria-disabled') !== 'true';
    const labelFor = (el) => {
      const labelled = el.getAttribute('aria-labelledby');
      if (labelled) {
        const text = normalize(labelled.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' '));
        if (text) return text;
      }
      const labels = Array.from(el.labels ?? []);
      if (labels.length) return normalize(labels.map((l) => l.innerText || l.textContent).join(' '));
      const role = el.parentElement?.closest('[role="radio"], [role="checkbox"]');
      const container = el.closest('label') ?? role ?? (el.parentElement?.querySelectorAll(selector).length === 1 ? el.parentElement : null);
      return normalize(el.getAttribute('aria-label') || container?.innerText || container?.textContent || el.innerText || '');
    };
    // Images (0.5.7): detection only, the DOM is never changed. A readable description (alt, aria-label, title; svg also
    // <title>) becomes text. A stem with an unreadable image sets `needsImage`; the panel then skips that question.
    const IMAGE_SELECTOR = 'img, svg, canvas, picture, [role="img"]';
    const GENERIC_IMAGE = /^(?:image|img|picture|photo|figure|graphic|diagram|изображение|рисунок|картинка|фото|график)(?:\s*\d+)?$/iu;
    const FILE_IMAGE = /\.(?:png|jpe?g|gif|webp|svg)$/iu;
    const readableImage = (text) => {
      const core = text.replace(/^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu, '');
      if (Array.from(core.replace(/[^\p{L}\p{N}]/gu, '')).length < 3 || !/\p{L}/u.test(core)) return false;
      return !GENERIC_IMAGE.test(core) && !FILE_IMAGE.test(core);
    };
    const imageDescription = (el) => {
      const candidates = [el.getAttribute('alt'), el.getAttribute('aria-label'), el.getAttribute('title')];
      if (el.localName === 'svg') candidates.push(el.querySelector('title')?.textContent);
      for (const raw of candidates) {
        const text = normalize(raw);
        if (text && readableImage(text)) return Array.from(text).slice(0, 200).join('');
      }
      return null;
    };
    // Decorative or tiny images are ignored: an ancestor hides it (aria-hidden, role presentation/none; checked first, no layout read),
    // both rendered sides under 24px (hidden ones measure 0), or alt="" with role=presentation/aria-hidden.
    const decorativeImage = (el) => {
      if (el.parentElement?.closest('[aria-hidden="true"], [role="presentation"], [role="none"]')) return true;
      const rect = el.getBoundingClientRect();
      if (rect.width < 24 && rect.height < 24) return true;
      return el.getAttribute('alt') === '' && (el.getAttribute('role') === 'presentation' || el.getAttribute('aria-hidden') === 'true');
    };
    // A <picture> is skipped when it wraps an <img>: the img is the one that counts. `exclude` runs before the layout read.
    const imagesIn = (node, exclude = () => false) => Array.from(node.querySelectorAll(IMAGE_SELECTOR)).filter((el) => !(el.localName === 'picture' && el.querySelector('img')) && !exclude(el) && !decorativeImage(el));
    // The element that holds an option's text and images: the label for native inputs, the element itself for role controls.
    const optionBox = (el) => (el.matches('input') ? (el.labels?.[0] ?? el.closest('label') ?? (el.parentElement?.querySelectorAll(selector).length === 1 ? el.parentElement : null)) : el) ?? null;
    const controlsOnPage = () => Array.from(document.querySelectorAll(selector)).filter((el) => {
      // Native inputs may themselves carry role=radio/checkbox.
      if (!el.matches('input') && el.querySelector(selector)) return false;
      const label = el.closest('label') ?? el.parentElement?.closest('[role="radio"], [role="checkbox"]');
      return visible(el) || Array.from(el.labels ?? []).some(visible) || visible(label) || (visible(el.parentElement) && el.parentElement.querySelectorAll(selector).length === 1 && Boolean(labelFor(el)));
    });
    const questionText = (root, controls) => {
      const labelled = root.getAttribute('aria-labelledby');
      if (labelled) {
        const text = normalize(labelled.split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? '').join(' '));
        if (text) return text;
      }
      const prompt = root.querySelector('legend, [data-testid*="prompt" i], .question-text, .qtext, .rc-FormPartsQuestionPrompt');
      const promptText = normalize(prompt?.innerText || prompt?.textContent);
      if (promptText) return promptText;
      let text = normalize(root.innerText || root.textContent);
      for (const control of controls) {
        const label = labelFor(control);
        const at = label ? text.lastIndexOf(label) : -1;
        if (at >= 0) text = normalize(text.slice(0, at) + ' ' + text.slice(at + label.length));
      }
      return text;
    };
    // Prompt of a text question (0.7.0). The Coursera numeric question labels its group with a legend that also holds page
    // chrome ("Question N" in a visually hidden span, a numbered heading). Chrome is removed by DOM markers, on a copy only,
    // and a text that is only chrome ("Question 6", "1 point", "Enter answer here") is dropped whole. Real words are kept.
    const CHROME = '[aria-hidden="true"], [data-testid="visually-hidden"], [data-testid="part-points"], script, style, noscript, input, textarea, select, button';
    const CHROME_ONLY = /^(?:Question\s+\d+|\d+\s+points?|Enter answer here)$/iu;
    const cleanText = (node) => {
      const copy = node.cloneNode(true);
      copy.querySelectorAll(CHROME).forEach((el) => el.remove());
      const text = normalize(copy.textContent);
      return CHROME_ONLY.test(text) ? '' : text;
    };
    const promptOf = (root) => {
      const id = (root.getAttribute('aria-labelledby') ?? '').split(/\s+/).find((x) => x && document.getElementById(x));
      const labelled = id ? document.getElementById(id) : null;
      return (labelled && cleanText(labelled)) || cleanText(root);
    };
    const explicit = '[data-question-id],[data-testid*="question" i], [data-test*="question" i], .question, .quiz-question, .assessment-question, .que, .rc-FormPartsQuestion, .rc-FormPartsMultipleChoiceQuestion, .rc-FormPartsCheckboxQuestion, fieldset, [role="radiogroup"], [role="group"]';
    function scan() {
      const all = controlsOnPage();
      const fields = textFieldsOnPage();
      const groups = new Map();
      const textGroups = new Map();
      const fieldsWithin = (node) => fields.filter((el) => node.contains(el));
      const choicesWithin = (node) => all.some((el) => node.contains(el));
      const insideCache = new Map();
      const inside = (node) => {
        if (!insideCache.has(node)) insideCache.set(node, all.filter((el) => node.contains(el)));
        return insideCache.get(node);
      };
      const valid = (node) => {
        if (!node || node === document.body || node === document.documentElement) return false;
        const choices = inside(node);
        return choices.length >= 2 && new Set(choices.map(kind)).size === 1 && new Set(choices.filter((el) => kind(el) === 'radio').map((el) => el.name).filter(Boolean)).size <= 1;
      };
      for (const control of all) {
        let root = null;
        for (let node = control.parentElement; node && node !== document.body; node = node.parentElement) {
          if (node.matches(explicit) && valid(node) && questionText(node, inside(node))) { root = node; break; }
        }
        if (!root && kind(control) === 'radio' && control.name) {
          const peers = all.filter((el) => kind(el) === 'radio' && el.name === control.name && el.form === control.form);
          if (peers.length > 1) {
            let node = control.parentElement;
            while (node && !peers.every((el) => node.contains(el))) node = node.parentElement;
            while (valid(node) && !questionText(node, inside(node))) node = node.parentElement;
            if (valid(node) && questionText(node, inside(node))) root = node;
          }
        }
        if (!root) {
          for (let node = control.parentElement; node && node !== document.body; node = node.parentElement) {
            if (!valid(node)) continue;
            let remaining = normalize(node.innerText || node.textContent);
            for (const item of inside(node)) {
              const label = labelFor(item);
              if (label) remaining = remaining.replace(label, '').trim();
            }
            if (remaining.length > 2) { root = node; break; }
          }
        }
        if (root && visible(root)) groups.set(root, inside(root));
      }
      // Nested roots. A fallback container (not question-like) that holds other question groups is a wrapper, not a
      // question. Its own controls are the ones no inner group owns. It is dropped when it owns none, or only one control that
      // has no question-like container between it and the wrapper: a lone control cannot be a question (two options minimum),
      // so it is left out and counted as skipped. Any other own control keeps the wrapper, and the nested check below fails
      // closed. Explicit question roots are never dropped. Computed on the full map before any deletion.
      const standalone = (control, root) => {
        for (let node = control.parentElement; node && node !== root; node = node.parentElement) if (node.matches(explicit)) return false;
        return true;
      };
      // A lone control is dropped only when it looks like a consent / honor-code / agreement control: the control itself or an
      // ancestor below the wrapper carries such a marker, or its visible label does. Anything else keeps the wrapper (fail closed).
      const AGREEMENT_MARKER = /agree|honou?r|acknowledg|consent|terms|policy|declar|attest|соглас|принима|подтверж|кодекс|чест/iu;
      const AGREEMENT_LABEL = /honou?r code|agree|understand that|consent|terms|соглас|кодекс чест/iu;
      const agreementLike = (control, root) => {
        for (let node = control; node && node !== root; node = node.parentElement) {
          const marks = ['data-testid', 'testid', 'data-test', 'id', 'class', 'name', 'aria-label', 'aria-roledescription'].map((a) => node.getAttribute?.(a) ?? '');
          if (marks.some((value) => AGREEMENT_MARKER.test(value))) return true;
        }
        return AGREEMENT_LABEL.test(labelFor(control));
      };
      const wrappers = [];
      for (const [root, controls] of groups) {
        if (root.matches(explicit)) continue;
        const inner = Array.from(groups.keys()).filter((other) => other !== root && root.contains(other));
        if (!inner.length) continue;
        const owned = new Set(inner.flatMap((other) => groups.get(other)));
        const own = controls.filter((el) => !owned.has(el));
        if (own.length === 0 || (own.length === 1 && standalone(own[0], root) && agreementLike(own[0], root))) wrappers.push(root);
      }
      for (const root of wrappers) groups.delete(root);
      // Text questions: the nearest question-like container holds exactly one field, no choice control, and a prompt.
      // Any other shape (two fields, a mix, no container) is not collected; it is counted as skipped below.
      for (const field of fields) {
        for (let node = field.parentElement; node && node !== document.body; node = node.parentElement) {
          if (!node.matches(explicit)) continue;
          if (fieldsWithin(node).length > 1 || choicesWithin(node)) break;
          // A read-only or disabled field is not an answer field: the question is not collected (no walk to a wider node).
          if (fieldsWithin(node).length === 1 && promptOf(node)) { if (editable(field) && visible(node)) textGroups.set(node, field); break; }
        }
      }
      const choiceEntries = Array.from(groups, ([root, controls]) => {
        // Stem images are the ones outside every option box. An unreadable one marks the question as needsImage.
        const boxes = controls.map(optionBox).filter(Boolean);
        let stemUnreadable = 0;
        const stemTags = [];
        for (const img of imagesIn(root, (el) => boxes.some((box) => box.contains(el)))) {
          const description = imageDescription(img);
          if (description) stemTags.push(`[изображение: ${description}]`); else stemUnreadable++;
        }
        let optionUnreadable = false;
        const options = controls.map((el, i) => {
          const label = labelFor(el);
          const tags = [];
          let unreadable = false;
          const box = optionBox(el);
          for (const img of box ? imagesIn(box) : []) {
            const description = imageDescription(img);
            if (description) tags.push(`[изображение: ${description}]`); else unreadable = true;
          }
          if (!label && !tags.length && !unreadable) throw new Error('У части вариантов нет доступного текста. Такой формат вопроса пока не поддерживается.');
          if (!label && unreadable) throw new Error('У части вариантов нет текста и описания картинки. Такой формат вопроса пока не поддерживается.');
          if (unreadable) optionUnreadable = true;
          return { id: `o${i + 1}`, text: [label, ...tags].filter(Boolean).join(' ') };
        });
        const base = questionText(root, controls);
        const text = [base, ...stemTags].filter(Boolean).join(' ');
        if (!text) throw new Error('Не удалось отделить вопрос от его вариантов.');
        return { kind: 'choice', root, controls, text, options, multiple: kind(controls[0]) === 'checkbox', needsImage: stemUnreadable > 0 || optionUnreadable };
      });
      // A choice question that contains a text field is mixed: it is not collected.
      const pureChoice = choiceEntries.filter((q) => fieldsWithin(q.root).length === 0);
      const textEntries = Array.from(textGroups, ([root, field]) => {
        const stemTags = [];
        let stemUnreadable = 0;
        for (const img of imagesIn(root)) {
          const description = imageDescription(img);
          if (description) stemTags.push(`[изображение: ${description}]`); else stemUnreadable++;
        }
        const text = [promptOf(root), ...stemTags].filter(Boolean).join(' ');
        return { kind: 'text', root, controls: [], field, text, options: [], multiple: false, needsImage: stemUnreadable > 0 };
      });
      // Question numbers follow the page order, whatever the kind (0.6.2 order is kept for choice-only pages).
      const entries = [...pureChoice, ...textEntries].sort((a, b) => (a.root.compareDocumentPosition(b.root) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
      if (entries.some((a) => entries.some((b) => a !== b && a.root.contains(b.root)))) throw new Error('Не удалось однозначно разделить вопросы. Разметка этого сайта требует адаптации.');
      const covered = new Set(entries.flatMap((q) => (q.kind === 'text' ? [q.field] : q.controls)));
      // needsImage is not part of canonList: it is a flag for the skip protocol, checked again at apply.
      const questions = entries.map((q, i) => ({ id: `q${i + 1}`, text: q.text, kind: q.kind, multiple: q.multiple, options: q.options, needsImage: q.needsImage }));
      // A field outside every question-like container (a search box, for example) is not a skipped question.
      const orphanFields = fields.filter((el) => !covered.has(el) && el.closest(explicit)).length;
      return { entries, questions, skipped: all.filter((el) => !covered.has(el)).length + orphanFields };
    }

    // Describes how the apply-time list differs from `expected`. Output is numbers and fixed labels only, never text.
    // Positions are compared by index; text lengths and shapes are counted in code points.
    const changeDiag = (expected, got) => {
      const before = Array.isArray(expected) ? expected : [];
      const after = Array.isArray(got) ? got : [];
      const same = (a, b) => canonList([a]) === canonList([b]);
      const keysOf = (v) => (v && typeof v === 'object' ? Object.keys(v) : null);
      const cap = (n) => Math.min(1000000, Math.max(0, Math.trunc(n) || 0));
      const str = (v) => (typeof v === 'string' ? v : '');
      const shape = (text) => {
        const out = { digits: 0, letters: 0, other: 0 };
        for (const ch of text) {
          if (/\d/.test(ch)) out.digits++;
          else if (/\p{L}/u.test(ch)) out.letters++;
          else out.other++;
        }
        return out;
      };
      let differing = 0;
      let firstDiff = -1;
      for (let i = 0; i < Math.max(before.length, after.length); i++) {
        if (!same(before[i], after[i])) { differing++; if (firstDiff < 0) firstDiff = i; }
      }
      // Key-order sensitive first difference: shows whether a key-order change is involved at that position.
      let strictFirst = -1;
      for (let i = 0; i < Math.max(before.length, after.length) && strictFirst < 0; i++) {
        if (JSON.stringify(before[i]) !== JSON.stringify(after[i])) strictFirst = i;
      }
      const diag = {
        expected: cap(before.length), got: cap(after.length), differing: cap(differing), firstDiff: firstDiff < 0 ? -1 : cap(firstDiff),
        part: 'count', optionsEqual: false, optIndex: null, keyOrderSame: null, canonSame: null,
        textLenOld: 0, textLenNew: 0, commonPrefix: 0, commonSuffix: 0, oldTail: 0,
        diffShape: { oldDigits: 0, newDigits: 0, oldLetters: 0, newLetters: 0, oldOther: 0, newOther: 0 },
      };
      if (strictFirst >= 0) {
        diag.keyOrderSame = JSON.stringify(keysOf(before[strictFirst])) === JSON.stringify(keysOf(after[strictFirst]));
        diag.canonSame = same(before[strictFirst], after[strictFirst]);
      }
      if (before.length !== after.length || firstDiff < 0) return diag;
      const a = before[firstDiff] ?? {};
      const b = after[firstDiff] ?? {};
      const oa = Array.isArray(a.options) ? a.options : [];
      const ob = Array.isArray(b.options) ? b.options : [];
      diag.optionsEqual = JSON.stringify(canonOptions(oa)) === JSON.stringify(canonOptions(ob));
      // `other`: kind, text, option count and option text are equal here, so a question or option id is what changed.
      let part = 'other';
      let oldText = null;
      let newText = null;
      if ((a.multiple === true) !== (b.multiple === true) || kindOf(a) !== kindOf(b)) part = 'kind';
      else if (a.text !== b.text) { part = 'text'; oldText = str(a.text); newText = str(b.text); }
      else if (oa.length !== ob.length) part = 'optCount';
      else {
        const j = oa.findIndex((o, k) => o?.text !== ob[k]?.text);
        if (j >= 0) { part = 'optText'; diag.optIndex = cap(j); oldText = str(oa[j]?.text); newText = str(ob[j]?.text); }
      }
      diag.part = part;
      if (oldText !== null) {
        const A = Array.from(oldText);
        const B = Array.from(newText);
        let p = 0;
        while (p < A.length && p < B.length && A[p] === B[p]) p++;
        let s = 0;
        while (s < A.length - p && s < B.length - p && A[A.length - 1 - s] === B[B.length - 1 - s]) s++;
        const middleOld = shape(A.slice(p, A.length - s).join(''));
        const middleNew = shape(B.slice(p, B.length - s).join(''));
        diag.textLenOld = cap(A.length);
        diag.textLenNew = cap(B.length);
        diag.commonPrefix = cap(p);
        diag.commonSuffix = cap(s);
        diag.oldTail = cap(A.length - p - s);
        diag.diffShape = {
          oldDigits: cap(middleOld.digits), newDigits: cap(middleNew.digits),
          oldLetters: cap(middleOld.letters), newLetters: cap(middleNew.letters),
          oldOther: cap(middleOld.other), newOther: cap(middleNew.other),
        };
      }
      return diag;
    };

    if (operation === 'collect') {
      const started = Date.now();
      const seen = new Set();
      const record = () => {
        const counts = new Map();
        for (const q of scan().questions) {
          const key = JSON.stringify([q.kind, q.text, q.multiple, q.options]);
          const count = (counts.get(key) ?? 0) + 1;
          counts.set(key, count);
          seen.add(`${key}:${count}`);
        }
      };
      const scrolling = new Set([document.scrollingElement]);
      for (const control of controlsOnPage()) {
        for (let node = control.parentElement; node && node !== document.body; node = node.parentElement) {
          if (node.scrollHeight > node.clientHeight + 100 && /auto|scroll/.test(getComputedStyle(node).overflowY)) scrolling.add(node);
        }
      }
      // Only the inline `scroll-behavior` is restored after the scan. Scroll positions are not: since 0.7.2 the page is left
      // at the last question (see the final scroll below), not at the position it had before the scan.
      const behaviors = Array.from(scrolling).filter(Boolean).map((el) => ({ el, behavior: el.style.scrollBehavior }));
      let incomplete = false;
      try {
        record();
        for (const { el } of behaviors) {
          el.style.scrollBehavior = 'auto';
          const step = Math.max(300, el.clientHeight * 0.8);
          let top = 0;
          let stable = 0;
          while (stable < 3) {
            if (Date.now() - started > 20000) { incomplete = true; break; }
            el.scrollTo({ top, left: el.scrollLeft, behavior: 'instant' });
            await new Promise((resolve) => setTimeout(resolve, 160));
            record();
            const bottom = Math.max(0, el.scrollHeight - el.clientHeight);
            if (top >= bottom) stable++; else stable = 0;
            top = Math.min(top + step, bottom);
          }
          if (incomplete) break;
        }
      } finally {
        for (const { el, behavior } of behaviors) el.style.scrollBehavior = behavior;
      }
      // Scrolling can re-render the list: wait, then scan until two scans in a row agree (three scans at most).
      await new Promise((resolve) => setTimeout(resolve, 600));
      let result = scan();
      let settled = false;
      for (let attempt = 1; attempt < 3; attempt++) {
        const previous = canonList(result.questions);
        await new Promise((resolve) => setTimeout(resolve, 300));
        result = scan();
        if (canonList(result.questions) === previous) { settled = true; break; }
      }
      if (incomplete) throw new Error('Не удалось закончить прокрутку за 20 секунд. Догрузи вопросы вручную и повтори.');
      if (seen.size > result.questions.length) throw new Error('Сайт удаляет вопросы при прокрутке. Для заполнения всего теста нужна адаптация этого сайта.');
      if (!result.questions.length) throw new Error('Вопросы с вариантами не найдены. Дождись загрузки теста. Нестандартная разметка и вложенные фреймы могут требовать адаптации.');
      // Final position (0.7.2): the page stays at the last question. One instant scroll, after the settle loop, so the
      // rescans above never see a position change. The inline `scroll-behavior` of the scrolling element and of the
      // scrollable ancestors is set to `auto` for this call only, so a site's `scroll-behavior: smooth` cannot turn it
      // into an animation. Other ancestors are not touched, so their attributes stay as the site left them.
      // No restore of earlier positions. `apply` does not scroll.
      const lastRoot = result.entries.at(-1)?.root;
      if (lastRoot && typeof lastRoot.scrollIntoView === 'function') {
        const chain = [document.scrollingElement];
        for (let node = lastRoot.parentElement; node; node = node.parentElement) if (node.scrollHeight > node.clientHeight) chain.push(node);
        const chainBehaviors = chain.filter(Boolean).map((el) => ({ el, behavior: el.style.scrollBehavior }));
        try {
          for (const { el } of chainBehaviors) el.style.scrollBehavior = 'auto';
          lastRoot.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
        } finally {
          for (const { el, behavior } of chainBehaviors) el.style.scrollBehavior = behavior;
        }
      }
      // `unsettled`: the last two scans still differed, so the list used here may not be the final one.
      return { questions: result.questions, skipped: result.skipped, unsettled: !settled };
    }
    const { entries, questions, skipped } = scan();
    if (operation === 'inspect') return { questions, skipped };
    // The coded refusal lets app.js recover by text instead of matching this message. `diag` holds numbers and labels only.
    if (operation !== 'apply' || canonList(questions) !== canonList(expected)) {
      // A throw inside changeDiag must not replace the coded refusal below.
      let diag;
      try { diag = changeDiag(expected, questions); } catch { diag = undefined; }
      throw Object.assign(new Error('Вопросы изменились во время запроса. Запусти решение заново.'), { code: 'questions-changed', diag });
    }
    // Canonical lists match. True here means only the key order differed (for example, after the transport sorted keys).
    const keyOrderDiffered = JSON.stringify(questions) !== JSON.stringify(expected);
    if (!questions.length || !Array.isArray(answers) || answers.length !== questions.length || new Set(answers.map((a) => a?.id)).size !== questions.length) throw new Error('Некорректное число ответов.');
    // Skip protocol (0.5.7): an answer with `options: []` marks a question as skipped. The skipped ids must equal the ids
    // this fresh scan flags as needsImage, in both directions; a forged or partial list is refused before any click.
    const skipIds = questions.filter((q, i) => entries[i].needsImage).map((q) => q.id).sort();
    const givenSkipIds = answers.filter((a) => typeof a?.id === 'string' && Array.isArray(a.options) && a.options.length === 0).map((a) => a.id).sort();
    if (JSON.stringify(skipIds) !== JSON.stringify(givenSkipIds)) throw new Error('Список пропусков не совпадает с картинками на странице. Заполнение отменено.');
    // Skipped questions are not clicked and not re-checked; they are covered by the canonical guard above.
    // A text answer is `{id, text}`; a choice answer is `{id, options}`. The other key in either shape is refused.
    const isTextAnswer = (value) => typeof value === 'string' && value.length > 0 && value.trim() === value && Array.from(value).length <= 200 && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(value);
    const plan = entries.flatMap((entry, i) => {
      if (entry.needsImage) return [];
      const answer = answers.find((a) => a?.id === questions[i].id);
      if (entry.kind === 'text') {
        if (answer?.options !== undefined || !isTextAnswer(answer?.text)) throw new Error('ИИ вернул недопустимый вариант. Заполнение отменено.');
        if (!editable(entry.field)) throw new Error('Поле ответа недоступно. Открой активную попытку.');
        // A field that already holds other text is left as it is; an identical value counts as answered.
        const filled = entry.field.value.trim() !== '' && entry.field.value !== answer.text;
        return [{ entry, text: answer.text, filled }];
      }
      const ids = answer?.options;
      if (answer?.text !== undefined || !Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length || (!entry.multiple && ids.length !== 1) || ids.some((id) => !entry.options.some((o) => o.id === id))) throw new Error('ИИ вернул недопустимый вариант. Заполнение отменено.');
      if (entry.controls.some((el) => !el.isConnected || el.disabled || el.getAttribute('aria-disabled') === 'true')) throw new Error('Вопросы недоступны для выбора. Открой активную попытку.');
      return [{ entry, ids }];
    });
    const checked = (el) => el.matches('input') ? el.checked : el.getAttribute('aria-checked') === 'true';
    let changed = 0;
    let typed = 0;
    for (const item of plan) {
      if (item.entry.kind === 'text') {
        if (item.filled) continue;
        const el = item.entry.field;
        if (!el.isConnected || !editable(el)) throw new Error('Страница изменилась во время заполнения. Некоторые ответы уже могли быть введены; проверь тест.');
        if (el.value !== item.text) {
          // The native setter bypasses the value tracker of React-controlled inputs, so the input event reaches the page as a change.
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, item.text);
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          changed++;
        }
        if (el.value !== item.text) throw new Error('Сайт не принял ответ в поле. Часть ответов могла быть введена; проверь тест.');
        typed++;
        continue;
      }
      const { entry, ids } = item;
      for (let i = 0; i < entry.controls.length; i++) {
        const el = entry.controls[i];
        const want = ids.includes(entry.options[i].id);
        if (!entry.multiple && !want) continue;
        if (!el.isConnected || el.disabled || el.getAttribute('aria-disabled') === 'true') throw new Error('Страница изменилась во время заполнения. Некоторые варианты уже могли быть отмечены; проверь тест.');
        if (checked(el) !== want) { el.click(); changed++; }
        if (checked(el) !== want) throw new Error('Сайт не принял выбор. Часть вариантов могла быть отмечена; проверь тест.');
      }
    }
    if (plan.some((item) => item.entry.kind !== 'text' && item.entry.controls.some((el, i) => !el.isConnected || checked(el) !== item.ids.includes(item.entry.options[i].id)))) throw new Error('Сайт изменил выбор. Часть вариантов могла быть отмечена; проверь тест.');
    if (plan.some((item) => item.entry.kind === 'text' && !item.filled && (!item.entry.field.isConnected || item.entry.field.value !== item.text))) throw new Error('Сайт изменил ответ в поле. Часть ответов могла быть введена; проверь тест.');
    // count is the number of questions answered on the page (skipped and already-filled fields excluded).
    // text is the number of text questions answered; filled is the number of text fields left as they were.
    const answered = plan.filter((item) => !item.filled);
    return { count: answered.length, changed, text: typed, filled: plan.length - answered.length, keyOrderDiffered };
  } catch (error) {
    return { pageError: error.message || 'Ошибка обработки страницы.', pageCode: error.code, ...(error.diag ? { pageDiag: error.diag } : {}) };
  }
}
