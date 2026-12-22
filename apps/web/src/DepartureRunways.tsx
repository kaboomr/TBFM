import { departureGroups, type NavData } from '@tbfm/engine';
import type { Flows } from './useFlows.ts';

const SOURCE = { you: 'set by you', ATIS: 'from the ATIS', takeoffs: 'from the last takeoff seen', wind: 'a guess from the forecast wind' } as const;

/** Which way each airport departs, where that changes how far a SID is to fly. */
export function DepartureRunways({ airports, flows, nav }: { airports: string[]; flows: Flows; nav: NavData }) {
  const rows = airports.map((icao) => ({ icao, groups: departureGroups(nav, icao) })).filter((r) => r.groups.length > 1);
  if (rows.length === 0) return null;
  return (
    <div className="row departing">
      {rows.map(({ icao, groups }) => {
        const use = flows.inUse[icao];
        const chosen = flows.departing[icao]?.join(' ') ?? '';
        const now = use && groups.filter((g) => g.runways.some((r) => use.runways.includes(r))).map((g) => g.name).join(' and ');
        return (
          <label key={icao}>
            {icao} departs
            <select
              value={chosen}
              onChange={(e) => { const g = groups.find((x) => x.runways.join(' ') === e.target.value); flows.setDeparting(icao, g?.runways ?? null, `${icao} departs ${g?.name ?? 'as worked out'}`); }}
            >
              <option value="">{use && use.from !== 'you' ? `${now ?? ''} (${SOURCE[use.from]})` : use ? 'Work it out' : 'Not known. SIDs are too short'}</option>
              {groups.map((g) => <option key={g.name} value={g.runways.join(' ')}>{g.name}{chosen === g.runways.join(' ') ? ` (${SOURCE.you})` : ''}</option>)}
            </select>
          </label>
        );
      })}
    </div>
  );
}
