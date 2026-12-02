import {
  asBytes,
  Emitter,
  FEC_RECEIVE_UUID,
  FEC_SEND_UUID,
  FEC_SERVICE_UUID,
  type DataLike,
  type FecTransport,
  type Unsubscribe,
} from '../../../core';

/** Other services the app may read later (Cycling Power, CSC, Device Information). */
const OPTIONAL_SERVICES: BluetoothServiceUUID[] = [FEC_SERVICE_UUID, 0x1818, 0x1816, 0x180a];

/**
 * FE-C over Web Bluetooth. `connect()` must run from a user gesture: it calls
 * `requestDevice()`, which makes main show the in-app picker.
 */
export class WebBluetoothFecTransport implements FecTransport {
  private device: BluetoothDevice | undefined;
  private receive: BluetoothRemoteGATTCharacteristic | undefined;
  private send: BluetoothRemoteGATTCharacteristic | undefined;
  private readonly notifications = new Emitter<DataLike>();
  private readonly drops = new Emitter<void>();
  /** Writes go one at a time: GATT rejects overlapping operations. */
  private writeQueue: Promise<void> = Promise.resolve();
  private closing = false;

  get deviceName(): string | undefined {
    return this.device?.name;
  }

  async connect(): Promise<void> {
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ services: [FEC_SERVICE_UUID] }],
      optionalServices: OPTIONAL_SERVICES,
    });
    if (this.device !== device) {
      this.device?.removeEventListener('gattserverdisconnected', this.handleDisconnected);
      device.addEventListener('gattserverdisconnected', this.handleDisconnected);
      this.device = device;
    }
    await this.open();
  }

  async reconnect(): Promise<void> {
    if (!this.device) throw new Error('No device to reconnect to');
    await this.open();
  }

  async disconnect(): Promise<void> {
    this.closing = true;
    try {
      if (this.receive) {
        this.receive.removeEventListener('characteristicvaluechanged', this.handleValue);
        await this.receive.stopNotifications().catch(() => undefined);
      }
      this.device?.gatt?.disconnect();
    } finally {
      this.receive = undefined;
      this.send = undefined;
      this.closing = false;
    }
  }

  write(bytes: Uint8Array): Promise<void> {
    const run = async () => {
      if (!this.send) throw new Error('Not connected');
      // Copy into a plain ArrayBuffer-backed array, as Web Bluetooth requires.
      await this.send.writeValueWithResponse(new Uint8Array(bytes));
    };
    const result = this.writeQueue.then(run, run);
    // Keep the queue going after a failed write.
    this.writeQueue = result.catch(() => undefined);
    return result;
  }

  onNotification(listener: (data: DataLike) => void): Unsubscribe {
    return this.notifications.on(listener);
  }

  onDisconnected(listener: () => void): Unsubscribe {
    return this.drops.on(listener);
  }

  private async open(): Promise<void> {
    const gatt = this.device?.gatt;
    if (!gatt) throw new Error('Device has no GATT server');
    const server = await gatt.connect();
    const service = await server.getPrimaryService(FEC_SERVICE_UUID);
    const [receive, send] = await Promise.all([
      service.getCharacteristic(FEC_RECEIVE_UUID),
      service.getCharacteristic(FEC_SEND_UUID),
    ]);
    // A characteristic object can be reused across reconnects; never add the listener twice.
    this.receive?.removeEventListener('characteristicvaluechanged', this.handleValue);
    receive.addEventListener('characteristicvaluechanged', this.handleValue);
    await receive.startNotifications();
    this.receive = receive;
    this.send = send;
  }

  private readonly handleValue = (event: Event) => {
    const value = (event.target as BluetoothRemoteGATTCharacteristic).value;
    // Copy: Chromium may reuse the buffer for the next notification.
    if (value) this.notifications.emit(asBytes(value).slice());
  };

  private readonly handleDisconnected = () => {
    this.receive = undefined;
    this.send = undefined;
    if (!this.closing) this.drops.emit();
  };
}
