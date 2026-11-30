import type { RemoteSession } from "./session.js";
import {
  buildSessionListPage,
  parseSessionListRequest,
  SessionListQueryError,
  type SessionListPage,
} from "./session-list-query.js";

type SessionListRouteBody = SessionListPage
  | { error: string; message: string };

export interface SessionListRouteResponse {
  statusCode: number;
  body: SessionListRouteBody;
}

export function handleSessionListRoute(input: {
  method: string;
  pathname: string;
  searchParams: URLSearchParams;
  listSessions: () => RemoteSession[];
}): SessionListRouteResponse | null {
  if (input.method !== "GET" || input.pathname !== "/sessions") {
    return null;
  }

  try {
    const query = parseSessionListRequest(input.searchParams);
    const sessions = input.listSessions();
    return {
      statusCode: 200,
      body: buildSessionListPage(sessions, query),
    };
  } catch (error) {
    if (error instanceof SessionListQueryError) {
      return {
        statusCode: 400,
        body: {
          error: "invalid_session_list_query",
          message: error.message,
        },
      };
    }
    throw error;
  }
}
