export const TEAM_OPEN_TICKETS_CHECKER = Symbol('TEAM_OPEN_TICKETS_CHECKER');

export interface TeamOpenTicketsChecker {
  countOpenTicketsForTeam(teamId: string): Promise<number>;
  reassignOpenTickets(fromTeamId: string, toTeamId: string): Promise<number>;
}
