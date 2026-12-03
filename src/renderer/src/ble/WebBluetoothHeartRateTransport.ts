import {
  asBytes,
  Emitter,
  HEART_RATE_MEASUREMENT_UUID,
  HEART_RATE_SERVICE_UUID,
  type DataLike,
  type HeartRateTransport,
  type Unsubscribe,
} from '../../../core';

/**
 * A standard Bluetooth heart-rate strap (Heart Rate service 0x180D) over Web
 * Bluetooth. Read-only: we only subscribe to Heart Rate Measurement.
 * `connect()` must run from a user gesture (it shows the in-app picker).
 */
export class WebBluetoothHeartRateTransport implements HeartRateTransport {
  private device: BluetoothDevice | undefined;
  private measurement: BluetoothRemoteGATTCharacteristic | undefined;
  private readonly notifications = new Emitter<DataLike>();
  private readonly drops = new Emitter<void>();
  private closing = false;

  get deviceName(): string | undefined {
    return this.device?.name;
  }

  async connect(): Promise<void> {
    const device = await navigator.bluetooth.requestDevice({
      filters: [{ services: [HEART_RATE_SERVICE_UUID] }],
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
      if (this.measurement) {
        this.measurement.removeEventListener('characteristicvaluechanged', this.handleValue);
        await this.measurement.stopNotifications().catch(() => undefined);
      }
      this.device?.gatt?.disconnect();
    } finally {
      this.measurement = undefined;
      this.closing = false;
    }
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
    const service = await server.getPrimaryService(HEART_RATE_SERVICE_UUID);
    const measurement = await service.getCharacteristic(HEART_RATE_MEASUREMENT_UUID);
    // A characteristic object can be reused across reconnects; never add the listener twice.
    this.measurement?.removeEventListener('characteristicvaluechanged', this.handleValue);
    measurement.addEventListener('characteristicvaluechanged', this.handleValue);
    await measurement.startNotifications();
    this.measurement = measurement;
  }

  private readonly handleValue = (event: Event) => {
    const value = (event.target as BluetoothRemoteGATTCharacteristic).value;
    // Copy: Chromium may reuse the buffer for the next notification.
    if (value) this.notifications.emit(asBytes(value).slice());
  };

  private readonly handleDisconnected = () => {
    this.measurement = undefined;
    if (!this.closing) this.drops.emit();
  };
}
