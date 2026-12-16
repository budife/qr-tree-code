import type { RefObject } from 'react';
import type { ViewMode } from '../scene';
import { FireIcon, RainIcon } from './icons';

interface WeatherControlsProps {
  controlsRef: RefObject<HTMLDivElement | null>;
  mode: ViewMode;
  rainOn: boolean;
  fireOn: boolean;
  fireLocked: boolean;
  onToggleRain: () => void;
  onFireClick: () => void;
}

export function WeatherControls({
  controlsRef,
  mode,
  rainOn,
  fireOn,
  fireLocked,
  onToggleRain,
  onFireClick,
}: WeatherControlsProps) {
  return (
    /* Weather only applies to the tree view, so the toggle fades out with it. */
    <div
      ref={controlsRef}
      className={`weather-controls${mode === 'code' ? ' weather-controls--hidden' : ''}`}
      role="group"
      aria-label="Cuaca"
    >
      <button
        className="weather"
        type="button"
        title="Hujan"
        aria-label="Hujan"
        aria-pressed={rainOn}
        onClick={onToggleRain}
      >
        <RainIcon />
      </button>
      <button
        className="weather"
        type="button"
        aria-label="Kebakaran"
        aria-pressed={fireOn}
        aria-disabled={fireLocked}
        onClick={onFireClick}
      >
        <FireIcon />
      </button>
    </div>
  );
}
