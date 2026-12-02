export { FEC_RECEIVE_UUID, FEC_SEND_UUID, FEC_SERVICE_UUID } from './ble';
export {
  encodeBasicResistance,
  encodeTargetPower,
  TARGET_POWER_MAX_W,
  TARGET_POWER_MIN_W,
} from './commands';
export {
  ANT_SYNC,
  AntMessageType,
  asBytes,
  buildFecFrame,
  FEC_CHANNEL,
  FEC_MESSAGE_LENGTH,
  FEC_PAGE_LENGTH,
  parseFecFrame,
  xorChecksum,
  type AntMessageTypeName,
  type DataLike,
  type FecFrame,
  type FecFrameError,
  type FecFrameErrorCode,
  type FecFrameResult,
} from './frame';
export {
  averagePowerBetween,
  decodeFecPage,
  FecPageNumber,
  type CommandStatus,
  type CommandStatusPage,
  type FecPage,
  type FecPageResult,
  type FeState,
  type GeneralFeDataPage,
  type SpecificTrainerDataPage,
  type TargetPowerStatus,
  type UnknownPage,
} from './pages';
export { decodeFecMessage, type FecMessageResult } from './message';
