import { tournamentBracket, tournamentRounds, type TournamentProgress } from './tournament.ts';

export function TournamentBracket({ progress, expanded }: { progress: TournamentProgress; expanded: boolean }) {
  const champion = progress.entrants.find(entry => entry.id === progress.winners[6]);

  return (
    <details className="tournament-bracket" open={expanded}>
      <summary>토너먼트 대진표</summary>
      {champion && <p>우승 · {champion.id === 'player' ? '나' : champion.name}</p>}
      <div className="bracket-rounds">
        {tournamentBracket(progress).map((fixtures, round) => (
          <div className="bracket-round" key={tournamentRounds[round]}>
            <h3>{tournamentRounds[round]}</h3>
            <ul aria-label={`${tournamentRounds[round]} 대진`}>
              {fixtures.map(({ index, left, right, winner }) => {
                const current = progress.active && progress.round === round + 1 && (left?.id === 'player' || right?.id === 'player');
                return (
                  <li key={index} aria-current={current ? 'step' : undefined}>
                    {[left, right].map((entrant, side) => (
                      <span key={side}>
                        <span>{entrant ? entrant.name : '미정'}{entrant?.strength != null && ` · 강도 ${entrant.strength}`}</span>
                        {entrant && entrant.id === winner && <strong>승리</strong>}
                      </span>
                    ))}
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </details>
  );
}
