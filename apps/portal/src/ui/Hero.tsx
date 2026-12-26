import type { ReactNode, Ref } from "react";
import { Scene, type SceneArt } from "./Art.tsx";

export interface HeroProps {
  id: string;
  title: string;
  /** Small line above the title: what this is about. */
  eyebrow?: string;
  /** Lines below the title. */
  children?: ReactNode;
  /** A strip along the bottom edge, e.g. the progress. */
  foot?: ReactNode;
  scene: SceneArt;
  headingRef?: Ref<HTMLHeadingElement>;
}

/** The head of a page: who asks for what, on the brand gradient, with a picture of it. */
export function Hero({ id, title, eyebrow, children, foot, scene, headingRef }: HeroProps) {
  return (
    <header className="hero">
      <div className="hero-main">
        <div className="hero-text">
          {eyebrow ? <p className="hero-eyebrow">{eyebrow}</p> : null}
          <h1 id={id} className="hero-title" tabIndex={-1} ref={headingRef}>
            {title}
          </h1>
          {children}
        </div>
        <Scene name={scene} className="hero-art" />
      </div>
      {foot ? <div className="hero-foot">{foot}</div> : null}
    </header>
  );
}
