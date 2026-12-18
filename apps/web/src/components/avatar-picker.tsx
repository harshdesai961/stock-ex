import { AVATAR_COLORS, AVATAR_ICONS, type Avatar } from '@stock-ex/shared';
import { AVATAR_COLOR_LABELS, AVATAR_ICON_LABELS, PlayerAvatar } from './player-avatar';

/**
 * Pick an avatar from the fixed set (spec 8: no uploads). Plain radio buttons posted to a server
 * action, so it works before JavaScript loads and with the keyboard.
 */
export function AvatarPicker({
  current,
  action,
}: {
  current: Avatar;
  action: (formData: FormData) => Promise<void>;
}) {
  return (
    <form action={action} className="space-y-4">
      <fieldset>
        <legend className="text-sm font-bold">Icon</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {AVATAR_ICONS.map((icon) => (
            <label
              key={icon}
              className="cursor-pointer rounded-full has-checked:ring-3 has-checked:ring-accent-400 has-focus-visible:outline-3 has-focus-visible:outline-accent-400"
            >
              <input
                type="radio"
                name="icon"
                value={icon}
                defaultChecked={current.icon === icon}
                className="sr-only"
              />
              <PlayerAvatar avatar={{ icon, color: current.color }} />
              <span className="sr-only">{AVATAR_ICON_LABELS.get(icon)}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className="text-sm font-bold">Colour</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {AVATAR_COLORS.map((color) => (
            <label
              key={color}
              className="cursor-pointer rounded-full has-checked:ring-3 has-checked:ring-accent-400 has-focus-visible:outline-3 has-focus-visible:outline-accent-400"
            >
              <input
                type="radio"
                name="color"
                value={color}
                defaultChecked={current.color === color}
                className="sr-only"
              />
              <PlayerAvatar avatar={{ icon: current.icon, color }} size="sm" />
              <span className="sr-only">{AVATAR_COLOR_LABELS.get(color)}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <button type="submit" className="btn-game btn-primary px-4 py-2">
        Save avatar
      </button>
    </form>
  );
}
