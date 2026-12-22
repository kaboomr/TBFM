import { thousands, timeToGo, utc } from './format.ts';
import type { FlightEta } from './useEtas.ts';

/** Every point ahead of one flight, with the reasons to doubt the times. */
export function FlightDetails({ callsign, model }: { callsign: string; model: FlightEta }) {
  const { route, prediction, fromTakeoff, start } = model;
  const time = (t: number): string => (fromTakeoff ? `+${timeToGo(t - start)}` : utc(t));
  return (
    <>
      <p>
        {prediction.reasons.length > 0 ? (
          <><b>Low confidence:</b> {prediction.reasons.join('. ')}.</>
        ) : (
          'Route, type and winds are known.'
        )}{' '}
        {route.star ? `STAR ${route.star}. ` : ''}
        {fromTakeoff && 'Times count from take-off. '}
        Beyond the last STAR point the path is a straight line to the airport, because the runway is not known. Vectors
        and holding are not included.
      </p>
      <table aria-label={`Points ahead of ${callsign}`}>
        <thead>
          <tr>
            <th>Point</th>
            <th className="num">{fromTakeoff ? 'Time' : 'ETA'}</th>
            <th className="num">Earliest</th>
            <th className="num">Latest</th>
            <th className="num">Altitude (ft)</th>
            <th className="num">Groundspeed (kt)</th>
            <th className="num">Distance (nm)</th>
          </tr>
        </thead>
        <tbody>
          {prediction.crossings.map((c, i) => (
            <tr key={i}>
              <td>{c.name}</td>
              <td className="num"><b>{time(c.eta)}</b></td>
              <td className="num">{time(c.earliest)}</td>
              <td className="num">{time(c.latest)}</td>
              <td className="num">{thousands(Math.round(c.altitudeFt / 100) * 100)}</td>
              <td className="num">{thousands(c.groundspeedKt)}</td>
              <td className="num">{thousands(c.distanceNm)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
