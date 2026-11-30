export type Json = Record<string, any>;
export interface DeviceData {
  node1: Json | null; node2: Json | null; env: Json | null; state: Json | null;
  cause: Json | null; health: Json | null; config: Json | null; alerts: Json | null;
}
export const emptyData: DeviceData = {
  node1: null, node2: null, env: null, state: null, cause: null, health: null, config: null, alerts: null,
};
