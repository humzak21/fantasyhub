import { Input } from '../ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectSeparator,
  SelectTrigger,
  SelectValue
} from '../ui/select';
import {
  CUSTOM_MILESTONE_CHOICES,
  MAX_TARGET_LABEL,
  TARGET_CUSTOM,
  TARGET_DATE
} from './milestones.js';

/**
 * When a take resolves: one of the season's milestones, a date, or the
 * author's own words.
 *
 * `value` is `milestoneFormFromTake`'s shape, `{ choice, date, label }`, and
 * `onChange` receives the next one. Picking "Pick a date…" or "Something
 * else…" opens the matching input under the `Select`. Those two lead the list,
 * because the calendar under them runs to every week of the season and a
 * choice below it is a choice nobody scrolls to. The composer and the
 * admin's editor both render this, so the two cannot offer different ways to
 * say when a take comes due.
 *
 * `options` are the fixed milestones (`milestoneOptions`, plus whatever the
 * caller needs selectable). `minDate` stops the date picker offering a day
 * that has gone; the form still checks it, through `milestoneFromForm`.
 */
export function MilestoneField({
  id,
  value,
  onChange,
  options,
  disabled = false,
  minDate
}) {
  const update = (patch) => onChange({ ...value, ...patch });

  return (
    <div className="space-y-2">
      <Select
        value={value.choice}
        onValueChange={(choice) => update({ choice })}
        disabled={disabled}
      >
        <SelectTrigger id={id}>
          <SelectValue placeholder="When does this settle?" />
        </SelectTrigger>
        <SelectContent>
          {CUSTOM_MILESTONE_CHOICES.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
          <SelectSeparator />
          {options.map((option) => (
            <SelectItem key={option.value} value={option.value}>
              {option.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      {value.choice === TARGET_DATE && (
        <Input
          id={`${id}-date`}
          type="date"
          aria-label="Resolves on"
          value={value.date}
          min={minDate}
          disabled={disabled}
          onChange={(event) => update({ date: event.target.value })}
        />
      )}

      {value.choice === TARGET_CUSTOM && (
        <Input
          id={`${id}-label`}
          aria-label="Resolves when"
          value={value.label}
          maxLength={MAX_TARGET_LABEL}
          disabled={disabled}
          placeholder="e.g. Before the next NFL season, or By 2028"
          onChange={(event) => update({ label: event.target.value })}
        />
      )}
    </div>
  );
}

export default MilestoneField;
