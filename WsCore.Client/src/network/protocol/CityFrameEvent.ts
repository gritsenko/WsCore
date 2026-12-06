import { MemoryPackWriter } from "./MemoryPackWriter.js";
import { MemoryPackReader } from "./MemoryPackReader.js";
import { CityDriverState } from "./CityDriverState.js";
import { CityNpcState } from "./CityNpcState.js";
import { CityWalkerState } from "./CityWalkerState.js";
import { CityOrderSpot } from "./CityOrderSpot.js";

export class CityFrameEvent {
    gameId: string | null;
    serverTimeMs: number;
    cars: (CityDriverState | null)[] | null;
    traffic: (CityNpcState | null)[] | null;
    walkers: (CityWalkerState | null)[] | null;
    orders: (CityOrderSpot | null)[] | null;

    constructor() {
        this.gameId = null;
        this.serverTimeMs = 0;
        this.cars = null;
        this.traffic = null;
        this.walkers = null;
        this.orders = null;

    }

    static serialize(value: CityFrameEvent | null): Uint8Array {
        const writer = MemoryPackWriter.getSharedInstance();
        this.serializeCore(writer, value);
        return writer.toArray();
    }

    static serializeCore(writer: MemoryPackWriter, value: CityFrameEvent | null): void {
        if (value == null) {
            writer.writeNullObjectHeader();
            return;
        }

        writer.writeObjectHeader(6);
        writer.writeString(value.gameId);
        writer.writeFloat64(value.serverTimeMs);
        writer.writeArray(value.cars, (writer, x) => CityDriverState.serializeCore(writer, x));
        writer.writeArray(value.traffic, (writer, x) => CityNpcState.serializeCore(writer, x));
        writer.writeArray(value.walkers, (writer, x) => CityWalkerState.serializeCore(writer, x));
        writer.writeArray(value.orders, (writer, x) => CityOrderSpot.serializeCore(writer, x));

    }

    static serializeArray(value: (CityFrameEvent | null)[] | null): Uint8Array {
        const writer = MemoryPackWriter.getSharedInstance();
        this.serializeArrayCore(writer, value);
        return writer.toArray();
    }

    static serializeArrayCore(writer: MemoryPackWriter, value: (CityFrameEvent | null)[] | null): void {
        writer.writeArray(value, (writer, x) => CityFrameEvent.serializeCore(writer, x));
    }

    static deserialize(buffer: ArrayBuffer): CityFrameEvent | null {
        return this.deserializeCore(new MemoryPackReader(buffer));
    }

    static deserializeCore(reader: MemoryPackReader): CityFrameEvent | null {
        const [ok, count] = reader.tryReadObjectHeader();
        if (!ok) {
            return null;
        }

        const value = new CityFrameEvent();
        if (count == 6) {
            value.gameId = reader.readString();
            value.serverTimeMs = reader.readFloat64();
            value.cars = reader.readArray(reader => CityDriverState.deserializeCore(reader));
            value.traffic = reader.readArray(reader => CityNpcState.deserializeCore(reader));
            value.walkers = reader.readArray(reader => CityWalkerState.deserializeCore(reader));
            value.orders = reader.readArray(reader => CityOrderSpot.deserializeCore(reader));

        }
        else if (count > 6) {
            throw new Error("Current object's property count is larger than type schema, can't deserialize about versioning.");
        }
        else {
            if (count == 0) return value;
            value.gameId = reader.readString(); if (count == 1) return value;
            value.serverTimeMs = reader.readFloat64(); if (count == 2) return value;
            value.cars = reader.readArray(reader => CityDriverState.deserializeCore(reader)); if (count == 3) return value;
            value.traffic = reader.readArray(reader => CityNpcState.deserializeCore(reader)); if (count == 4) return value;
            value.walkers = reader.readArray(reader => CityWalkerState.deserializeCore(reader)); if (count == 5) return value;
            value.orders = reader.readArray(reader => CityOrderSpot.deserializeCore(reader)); if (count == 6) return value;

        }
        return value;
    }

    static deserializeArray(buffer: ArrayBuffer): (CityFrameEvent | null)[] | null {
        return this.deserializeArrayCore(new MemoryPackReader(buffer));
    }

    static deserializeArrayCore(reader: MemoryPackReader): (CityFrameEvent | null)[] | null {
        return reader.readArray(reader => CityFrameEvent.deserializeCore(reader));
    }
}
