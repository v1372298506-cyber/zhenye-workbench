import { illustrationDots, loginContent } from './login-content';

export function PlaceholderMark({ size = 30 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 30 30" fill="none" aria-hidden="true">
    <path d="M15 2 28 15 15 28 2 15Z" stroke="currentColor" strokeWidth="1.8"/>
    <path d="M15 7 23 15 15 23 7 15Z" stroke="currentColor" strokeWidth="1.3" opacity=".55"/>
    <circle cx="15" cy="15" r="3" fill="var(--auth-accent)"/>
  </svg>;
}

/** Original geometric placeholder; the reference brand, planet and equations are not reused. */
export function PlaceholderIllustration() {
  return <svg viewBox="0 0 560 480" role="img" aria-label="几何图形插画占位，可替换为品牌图片">
    <defs><clipPath id="workspace-illustration-clip"><circle cx="248" cy="310" r="140"/></clipPath></defs>
    <circle cx="248" cy="310" r="140" fill="#fcf6f7"/>
    <g clipPath="url(#workspace-illustration-clip)">
      <path d="M94 296c81-83 198-107 310-23v81c-112-84-229-60-310 23Z" fill="var(--auth-accent)"/>
      <path d="M145 411c66-64 142-82 224-23v72H145Z" fill="var(--auth-accent)" opacity=".88"/>
      <rect x="195" y="226" width="107" height="116" rx="14" fill="#fcf6f7" stroke="#100a0b" strokeWidth="2.2" transform="rotate(-9 248 284)"/>
      <path d="m220 278 17 18 34-40" fill="none" stroke="#100a0b" strokeWidth="4" strokeLinecap="round" strokeLinejoin="round"/>
      <circle cx="160" cy="355" r="7" fill="#100a0b"/>
      <circle cx="330" cy="358" r="7" fill="#100a0b"/>
      <path d="M219 392h55M234 407h25" stroke="#100a0b" strokeWidth="2.2" strokeLinecap="round"/>
    </g>
    <g transform="translate(410 79) rotate(-12)">
      <rect x="-86" y="-21" width="172" height="42" rx="10" fill="none" stroke="#fcf6f7" strokeWidth="2"/>
      <circle cx="-57" cy="0" r="8" fill="var(--auth-accent)"/>
      <path d="M-34 0H6M21 0h38" stroke="#fcf6f7" strokeWidth="2.2" strokeLinecap="round"/>
      <path d="M0 21v23" stroke="#fcf6f7" strokeWidth="2" strokeDasharray="4 5"/>
      <rect x="-14" y="44" width="28" height="28" rx="8" fill="var(--auth-accent)"/>
    </g>
    <g fill="#fcf6f7">
      <rect x="139" y="87" width="95" height="63" rx="12"/>
      <path d="m182 150 10 18 5-18Z"/>
      <rect x="272" y="151" width="177" height="59" rx="12"/>
      <path d="m299 210-4 17 20-17Z"/>
    </g>
    <g stroke="#100a0b" strokeWidth="2.4" fill="none" strokeLinecap="round">
      <path d="M163 112h17m-17 12h40m-13-12h13M297 174h74m-74 13h108"/>
    </g>
    <circle cx="417" cy="173" r="5" fill="var(--auth-accent)"/>
  </svg>;
}

export function LoginBrandPanel() {
  return <section className="signin-brand si-relative si-overflow-hidden si-text-auth-contrast" aria-label="品牌展示">
    <svg className="signin-stars si-pointer-events-none si-absolute si-inset-0 si-h-full si-w-full" viewBox="0 0 800 900" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <g fill="#f6eced">{illustrationDots.map((dot, index) => <rect key={index} x={dot.x} y={dot.y} width={dot.size} height={dot.size} opacity={dot.opacity}/>)}</g>
    </svg>
    <div className="signin-wordmark si-relative si-inline-flex si-items-center si-gap-[10px] si-self-start" aria-label={loginContent.brandLabel}>
      <PlaceholderMark/><span>{loginContent.brand}</span>
    </div>
    <div className="signin-stage si-relative si-flex si-flex-1 si-items-center si-justify-center"><PlaceholderIllustration/></div>
    <p className="signin-claim si-relative si-mx-auto si-text-center si-font-bold">{loginContent.claim.map(line => <span className="si-block" key={line}>{line}</span>)}</p>
  </section>;
}
