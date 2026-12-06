import { MemoryPackWriter } from "./MemoryPackWriter.js";
import { MemoryPackReader } from "./MemoryPackReader.js";

export class CityProfileEvent {
    gameId: string | null;
    money: number;
    ownedCars: number;
    selectedCar: number;
    damage: Uint8Array | null;
    saved: boolean;
    orderId: number;
    orderKind: number;
    orderX: number;
    orderZ: number;
    orderReward: number;
    orderDeadlineMs: number;
    orderTipMs: number;
    quality: number;
    streak: number;
    deliveries: number;
    cooldownUntilMs: number;

    constructor() {
        this.gameId = null;
        this.money = 0;
        this.ownedCars = 0;
        this.selectedCar = 0;
        this.damage = null;
        this.saved = false;
        this.orderId = 0;
        this.orderKind = 0;
        this.orderX = 0;
        this.orderZ = 0;
        this.orderReward = 0;
        this.orderDeadlineMs = 0;
        this.orderTipMs = 0;
        this.quality = 0;
        this.streak = 0;
        this.deliveries = 0;
        this.cooldownUntilMs = 0;

    }

    static serialize(value: CityProfileEvent | null): Uint8Array {
        const writer = MemoryPackWriter.getSharedInstance();
        this.serializeCore(writer, value);
        return writer.toArray();
    }

    static serializeCore(writer: MemoryPackWriter, value: CityProfileEvent | null): void {
        if (value == null) {
            writer.writeNullObjectHeader();
            return;
        }

        writer.writeObjectHeader(17);
        writer.writeString(value.gameId);
        writer.writeInt32(value.money);
        writer.writeUint8(value.ownedCars);
        writer.writeUint8(value.selectedCar);
        writer.writeUint8Array(value.damage);
        writer.writeBoolean(value.saved);
        writer.writeUint32(value.orderId);
        writer.writeUint8(value.orderKind);
        writer.writeFloat32(value.orderX);
        writer.writeFloat32(value.orderZ);
        writer.writeInt32(value.orderReward);
        writer.writeFloat64(value.orderDeadlineMs);
        writer.writeFloat64(value.orderTipMs);
        writer.writeUint8(value.quality);
        writer.writeUint8(value.streak);
        writer.writeInt32(value.deliveries);
        writer.writeFloat64(value.cooldownUntilMs);

    }

    static serializeArray(value: (CityProfileEvent | null)[] | null): Uint8Array {
        const writer = MemoryPackWriter.getSharedInstance();
        this.serializeArrayCore(writer, value);
        return writer.toArray();
    }

    static serializeArrayCore(writer: MemoryPackWriter, value: (CityProfileEvent | null)[] | null): void {
        writer.writeArray(value, (writer, x) => CityProfileEvent.serializeCore(writer, x));
    }

    static deserialize(buffer: ArrayBuffer): CityProfileEvent | null {
        return this.deserializeCore(new MemoryPackReader(buffer));
    }

    static deserializeCore(reader: MemoryPackReader): CityProfileEvent | null {
        const [ok, count] = reader.tryReadObjectHeader();
        if (!ok) {
            return null;
        }

        const value = new CityProfileEvent();
        if (count == 17) {
            value.gameId = reader.readString();
            value.money = reader.readInt32();
            value.ownedCars = reader.readUint8();
            value.selectedCar = reader.readUint8();
            value.damage = reader.readUint8Array();
            value.saved = reader.readBoolean();
            value.orderId = reader.readUint32();
            value.orderKind = reader.readUint8();
            value.orderX = reader.readFloat32();
            value.orderZ = reader.readFloat32();
            value.orderReward = reader.readInt32();
            value.orderDeadlineMs = reader.readFloat64();
            value.orderTipMs = reader.readFloat64();
            value.quality = reader.readUint8();
            value.streak = reader.readUint8();
            value.deliveries = reader.readInt32();
            value.cooldownUntilMs = reader.readFloat64();

        }
        else if (count > 17) {
            throw new Error("Current object's property count is larger than type schema, can't deserialize about versioning.");
        }
        else {
            if (count == 0) return value;
            value.gameId = reader.readString(); if (count == 1) return value;
            value.money = reader.readInt32(); if (count == 2) return value;
            value.ownedCars = reader.readUint8(); if (count == 3) return value;
            value.selectedCar = reader.readUint8(); if (count == 4) return value;
            value.damage = reader.readUint8Array(); if (count == 5) return value;
            value.saved = reader.readBoolean(); if (count == 6) return value;
            value.orderId = reader.readUint32(); if (count == 7) return value;
            value.orderKind = reader.readUint8(); if (count == 8) return value;
            value.orderX = reader.readFloat32(); if (count == 9) return value;
            value.orderZ = reader.readFloat32(); if (count == 10) return value;
            value.orderReward = reader.readInt32(); if (count == 11) return value;
            value.orderDeadlineMs = reader.readFloat64(); if (count == 12) return value;
            value.orderTipMs = reader.readFloat64(); if (count == 13) return value;
            value.quality = reader.readUint8(); if (count == 14) return value;
            value.streak = reader.readUint8(); if (count == 15) return value;
            value.deliveries = reader.readInt32(); if (count == 16) return value;
            value.cooldownUntilMs = reader.readFloat64(); if (count == 17) return value;

        }
        return value;
    }

    static deserializeArray(buffer: ArrayBuffer): (CityProfileEvent | null)[] | null {
        return this.deserializeArrayCore(new MemoryPackReader(buffer));
    }

    static deserializeArrayCore(reader: MemoryPackReader): (CityProfileEvent | null)[] | null {
        return reader.readArray(reader => CityProfileEvent.deserializeCore(reader));
    }
}
