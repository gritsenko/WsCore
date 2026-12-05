import { MemoryPackWriter } from "./MemoryPackWriter.js";
import { MemoryPackReader } from "./MemoryPackReader.js";
import { CityCarState } from "./CityCarState.js";

export class CityTimedSnapshotEvent {
    gameId: string | null;
    serverTimeMs: number;
    cars: (CityCarState | null)[] | null;

    constructor() {
        this.gameId = null;
        this.serverTimeMs = 0;
        this.cars = null;

    }

    static serialize(value: CityTimedSnapshotEvent | null): Uint8Array {
        const writer = MemoryPackWriter.getSharedInstance();
        this.serializeCore(writer, value);
        return writer.toArray();
    }

    static serializeCore(writer: MemoryPackWriter, value: CityTimedSnapshotEvent | null): void {
        if (value == null) {
            writer.writeNullObjectHeader();
            return;
        }

        writer.writeObjectHeader(3);
        writer.writeString(value.gameId);
        writer.writeFloat64(value.serverTimeMs);
        writer.writeArray(value.cars, (writer, x) => CityCarState.serializeCore(writer, x));

    }

    static serializeArray(value: (CityTimedSnapshotEvent | null)[] | null): Uint8Array {
        const writer = MemoryPackWriter.getSharedInstance();
        this.serializeArrayCore(writer, value);
        return writer.toArray();
    }

    static serializeArrayCore(writer: MemoryPackWriter, value: (CityTimedSnapshotEvent | null)[] | null): void {
        writer.writeArray(value, (writer, x) => CityTimedSnapshotEvent.serializeCore(writer, x));
    }

    static deserialize(buffer: ArrayBuffer): CityTimedSnapshotEvent | null {
        return this.deserializeCore(new MemoryPackReader(buffer));
    }

    static deserializeCore(reader: MemoryPackReader): CityTimedSnapshotEvent | null {
        const [ok, count] = reader.tryReadObjectHeader();
        if (!ok) {
            return null;
        }

        const value = new CityTimedSnapshotEvent();
        if (count == 3) {
            value.gameId = reader.readString();
            value.serverTimeMs = reader.readFloat64();
            value.cars = reader.readArray(reader => CityCarState.deserializeCore(reader));

        }
        else if (count > 3) {
            throw new Error("Current object's property count is larger than type schema, can't deserialize about versioning.");
        }
        else {
            if (count == 0) return value;
            value.gameId = reader.readString(); if (count == 1) return value;
            value.serverTimeMs = reader.readFloat64(); if (count == 2) return value;
            value.cars = reader.readArray(reader => CityCarState.deserializeCore(reader)); if (count == 3) return value;

        }
        return value;
    }

    static deserializeArray(buffer: ArrayBuffer): (CityTimedSnapshotEvent | null)[] | null {
        return this.deserializeArrayCore(new MemoryPackReader(buffer));
    }

    static deserializeArrayCore(reader: MemoryPackReader): (CityTimedSnapshotEvent | null)[] | null {
        return reader.readArray(reader => CityTimedSnapshotEvent.deserializeCore(reader));
    }
}
