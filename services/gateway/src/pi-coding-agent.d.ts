declare module "@earendil-works/pi-coding-agent" {
  export const createAgentSession: (...args: any[]) => Promise<any>;
  export const SessionManager: any;
}
