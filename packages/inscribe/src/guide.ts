import { player, type SceneName } from './guide-scenes';
import { guideSeen, type GuideTopic } from './guide-seen';

/**
 * The guide: five small screens that explain a site, the same window on both.
 * It opens by itself on somebody's first visit, and again from its button.
 */

export type GuideSite = 'perm' | 'wiki';

export interface GuideOptions {
  site: GuideSite;
  /** Whether this site offers a pocket, and whether it can be filled with SOL right there. */
  pocket: boolean;
  swap: boolean;
  /** False while nothing can be paid yet. */
  payments: boolean;
  /** Opened from a question next to paying: starts there, and ends where the visitor was. */
  about?: GuideTopic;
  /** The last button starts doing it. Left out where the visitor is in the middle of something. */
  onStart?: () => void;
}

interface Choice {
  scene: SceneName;
  title: string;
  text: string;
}

export interface GuideStep {
  title: string;
  text: string;
  more?: string;
  warn?: string;
  /** One picture, or two ways to choose from with a picture each. */
  scene?: SceneName;
  choices?: Choice[];
}

type Offer = Pick<GuideOptions, 'site' | 'pocket' | 'swap' | 'payments'>;

const payStep = (o: Offer): GuideStep => {
  const wiki = o.site === 'wiki';
  const coins: Choice = {
    scene: 'coins',
    title: wiki ? 'i have litecoin' : 'i have litecoin or bitcoin',
    text: wiki
      ? 'send the exact amount shown, from any litecoin wallet or exchange. nothing to connect.'
      : 'send the exact amount shown, from your own wallet. nothing to connect.',
  };
  const pocket: Choice = {
    scene: 'pocket',
    title: 'i have SOL or something else',
    text: `fill your pocket once: a little litecoin in your browser that pays for many saves. ${
      o.swap
        ? 'SOL is swapped on the way, so the money can take a few minutes to show up.'
        : 'a swap service can turn other coins into litecoin. new money can take a few minutes to show up.'
    }`,
  };
  return {
    title: 'pay the network',
    text: wiki
      ? 'you see the price first. the money goes to the network, PERM adds no fee.'
      : 'only for storing. the money goes to the network, PERM adds no fee.',
    ...(o.payments ? {} : { warn: 'paying opens soon. you can already look around and choose.' }),
    ...(o.pocket ? { choices: [coins, pocket] } : { scene: 'coins', more: coins.text }),
  };
};

export function guideSteps(o: Offer): GuideStep[] {
  if (o.site === 'wiki') {
    return [
      {
        scene: 'book',
        title: 'all of wikipedia, kept forever',
        text: 'read it like the wikipedia you know, free and without an account. and help to write it to a blockchain, where nobody can delete it.',
        more: 'to PERM an article means to make it permanent.',
      },
      {
        scene: 'pick',
        title: 'choose an article',
        text: 'search for something you love, or browse the topics.',
        more: 'no favorite? choose "just help", and we pick well-known articles that nobody has saved yet.',
      },
      {
        scene: 'name',
        title: 'add your name',
        text: 'it stands under the article for good: made permanent by you.',
        more: 'a nickname is fine. leave it empty to stay anonymous. it can never be changed later.',
      },
      payStep(o),
      {
        scene: 'circle',
        title: 'you are part of the circle',
        text: 'the article is permanent now, with your name under it. you also get a picture to share.',
        more: 'connect your wallet to see everything you saved.',
      },
    ];
  }
  return [
    {
      scene: 'globe',
      title: 'keep a file forever',
      text: 'websites close and drives break. PERM writes your file to a public blockchain. thousands of computers keep a copy, and nobody can delete it.',
      more: 'no account needed. this takes one minute.',
    },
    {
      scene: 'drop',
      title: 'drop your file',
      text: 'a photo, a song, a document: anything works.',
      more: 'your browser looks through it first and warns you about private things, such as a password or the place where a photo was taken.',
    },
    {
      title: 'choose how to keep it',
      text: 'you always see the price before you decide.',
      choices: [
        {
          scene: 'proof',
          title: 'free proof',
          text: 'shows that your exact file existed today. the file stays private, with you. costs nothing.',
        },
        {
          scene: 'chain',
          title: 'store it forever',
          text: 'the file itself is written into a blockchain, such as bitcoin or litecoin. anyone with the link can open it.',
        },
      ],
    },
    payStep(o),
    {
      scene: 'file',
      title: 'done. it stays.',
      text: 'you get a link that anyone can open. find any stored file again under view, and check a free proof under verify.',
      warn: 'what you store is public and can never be deleted. never store anything private.',
    },
  ];
}

const PAY_STEP = 3;
const PERSON = ' o \n/|\\\n/ \\';
const CHEER = '\\o/\n | \n/ \\';

// --- the window ------------------------------------------------------------------------------------

/** After closing, a word at the button that opens it again. */
function pointAtButton() {
  const button = document.querySelector<HTMLElement>('[data-guide=""]');
  if (!button?.offsetWidth) return;
  document.querySelector('.guide-tip')?.remove();
  button.classList.add('guide-flash');
  const tip = document.createElement('p');
  tip.className = 'guide-tip';
  tip.setAttribute('role', 'status');
  tip.textContent = 'open the guide again here';
  document.body.append(tip);
  const r = button.getBoundingClientRect();
  tip.style.top = `${r.bottom + scrollY + 8}px`;
  tip.style.left = `${clampLeft(r.left + r.width / 2 - tip.offsetWidth / 2, tip.offsetWidth)}px`;
  setTimeout(() => {
    tip.remove();
    button.classList.remove('guide-flash');
  }, 4_200);
}
const clampLeft = (x: number, width: number) => Math.max(8, Math.min(document.documentElement.clientWidth - width - 8, x));

export function openGuide(o: GuideOptions) {
  if (document.querySelector('dialog.guide')) return;
  const steps = guideSteps(o);
  const start = o.about ? undefined : o.onStart;
  let at = o.about ? PAY_STEP : 0;
  let choice = o.about === 'pocket' && o.pocket ? 1 : 0;

  // Every word below is from this file, so it can go in as markup.
  const box = document.createElement('dialog');
  box.className = 'guide';
  box.setAttribute('aria-labelledby', 'guide-title');
  box.innerHTML = `<div class="guide-window"><div class="guide-art"><canvas></canvas><button class="guide-skip" data-g="skip"></button></div>
  <div class="guide-text" data-g="text" aria-live="polite"></div>
  <div class="guide-foot"><button class="btn" data-g="back">back</button><div class="guide-people" role="group" aria-label="steps">${steps
    .map(
      (s, i) =>
        `<button data-step="${i}" aria-label="step ${i + 1} of ${steps.length}: ${s.title}"><pre aria-hidden="true"></pre></button>`,
    )
    .join('')}</div><button class="btn btn--solid" data-g="next"></button></div></div>`;
  const $ = (name: string) => box.querySelector<HTMLElement>(`[data-g="${name}"]`)!;
  const play = player(box.querySelector('canvas')!);

  const picture = () => {
    const step = steps[at]!;
    play(step.choices?.[choice]?.scene ?? step.scene ?? null);
  };
  const draw = () => {
    const step = steps[at]!;
    const last = at === steps.length - 1;
    box.classList.toggle('guide--two', !!step.choices);
    $('text').innerHTML =
      `<h2 id="guide-title">${step.title}</h2><p>${step.text}</p>${step.more ? `<p class="dim">${step.more}</p>` : ''}${step.warn ? `<p class="guide-warn">! ${step.warn}</p>` : ''}${
        step.choices
          ? `<div class="guide-two">${step.choices.map((c, i) => `<button data-choice="${i}" aria-pressed="${i === choice}"><strong>${c.title}</strong><span>${c.text}</span></button>`).join('')}</div>`
          : ''
      }`;
    $('text').scrollTop = 0;
    box.querySelectorAll<HTMLElement>('[data-step]').forEach((b, i) => {
      b.className = i <= at ? 'on' : '';
      if (i === at) b.setAttribute('aria-current', 'step');
      else b.removeAttribute('aria-current');
      b.firstElementChild!.textContent = i === at ? CHEER : PERSON;
    });
    $('back').style.visibility = at ? 'visible' : 'hidden';
    $('skip').textContent = last || o.about ? 'close x' : 'skip x';
    $('next').textContent =
      last || o.about ? (!start ? 'got it' : o.site === 'wiki' ? 'choose an article' : 'choose a file') : at ? 'next' : 'show me how';
    picture();
  };
  const show = (step: number) => {
    if (step < 0 || step >= steps.length) return;
    at = step;
    choice = 0;
    draw();
  };

  $('skip').onclick = () => box.close();
  $('back').onclick = () => show(at - 1);
  $('next').onclick = () => {
    if (!o.about && at < steps.length - 1) return show(at + 1);
    box.close();
    start?.();
  };
  box.onclick = (e) => {
    const el = e.target as Element;
    if (el === box) return box.close();
    const step = el.closest<HTMLElement>('[data-step]');
    if (step) return show(Number(step.dataset.step));
    const picked = el.closest<HTMLElement>('[data-choice]');
    if (!picked) return;
    choice = Number(picked.dataset.choice);
    for (const b of box.querySelectorAll('[data-choice]')) b.setAttribute('aria-pressed', String(b === picked));
    picture();
  };
  box.onkeydown = (e) => {
    if (e.key === 'ArrowRight') show(at + 1);
    if (e.key === 'ArrowLeft') show(at - 1);
  };
  let touch: Touch | undefined;
  box.addEventListener('touchstart', (e) => void (touch = e.touches.length === 1 ? e.touches[0] : undefined), { passive: true });
  box.addEventListener('touchend', (e) => {
    const end = e.changedTouches[0];
    if (!touch || !end) return;
    const x = end.clientX - touch.clientX;
    const y = end.clientY - touch.clientY;
    if (Math.abs(x) > 50 && Math.abs(x) > Math.abs(y) * 1.5) show(at + (x < 0 ? 1 : -1));
  });
  box.onclose = () => {
    play(null);
    box.remove();
    if (o.about) return;
    guideSeen();
    pointAtButton();
  };

  document.body.append(box);
  draw();
  box.showModal();
  $('next').focus({ preventScroll: true });
}
