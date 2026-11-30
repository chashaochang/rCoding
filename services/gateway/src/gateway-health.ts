export type GatewayHealthInput = {
  gatewayName: string;
  gatewayVersion: string;
};

export function buildGatewayHealthResponse(
  input: GatewayHealthInput,
  now: () => Date = () => new Date(),
) {
  return {
    ok: true as const,
    gatewayName: input.gatewayName,
    gatewayVersion: input.gatewayVersion,
    timestamp: now().toISOString(),
  };
}
