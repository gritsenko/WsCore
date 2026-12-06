import { MemoryPackWriter } from "./MemoryPackWriter.js";
import { MemoryPackReader } from "./MemoryPackReader.js";

export class CityWalkerState {
    id: number;
    x: number;
    z: number;
    heading: number;
    state: number;
    look: number;

    constructor() {
        this.id = 0;
        this.x = 0;
        this.z = 0;
        this.heading = 0;
        this.state = 0;
        this.look = 0;

    }

    static serialize(value: CityWalkerState | null): Uint8Array {
        const writer = MemoryPackWriter.getSharedInstance();
        this.serializeCore(writer, value);
        return writer.toArray();
    }

    static serializeCore(writer: MemoryPackWriter, value: CityWalkerState | null): void {
        if (value == null) {
            writer.writeNullObjectHeader();
            return;
        }

        writer.writeObjectHeader(6);
        writer.writeUint16(value.id);
        writer.writeFloat32(value.x);
        writer.writeFloat32(value.z);
        writer.writeFloat32(value.heading);
        writer.writeUint8(value.state);
        writer.writeUint8(value.look);

    }

    static serializeArray(value: (CityWalkerState | null)[] | null): Uint8Array {
        const writer = MemoryPackWriter.getSharedInstance();
        this.serializeArrayCore(writer, value);
        return writer.toArray();
    }

    static serializeArrayCore(writer: MemoryPackWriter, value: (CityWalkerState | null)[] | null): void {
        writer.writeArray(value, (writer, x) => CityWalkerState.serializeCore(writer, x));
    }

    static deserialize(buffer: ArrayBuffer): CityWalkerState | null {
        return this.deserializeCore(new MemoryPackReader(buffer));
    }

    static deserializeCore(reader: MemoryPackReader): CityWalkerState | null {
        const [ok, count] = reader.tryReadObjectHeader();
        if (!ok) {
            return null;
        }

        const value = new CityWalkerState();
        if (count == 6) {
            value.id = reader.readUint16();
            value.x = reader.readFloat32();
            value.z = reader.readFloat32();
            value.heading = reader.readFloat32();
            value.state = reader.readUint8();
            value.look = reader.readUint8();

        }
        else if (count > 6) {
            throw new Error("Current object's property count is larger than type schema, can't deserialize about versioning.");
        }
        else {
            if (count == 0) return value;
            value.id = reader.readUint16(); if (count == 1) return value;
            value.x = reader.readFloat32(); if (count == 2) return value;
            value.z = reader.readFloat32(); if (count == 3) return value;
            value.heading = reader.readFloat32(); if (count == 4) return value;
            value.state = reader.readUint8(); if (count == 5) return value;
            value.look = reader.readUint8(); if (count == 6) return value;

        }
        return value;
    }

    static deserializeArray(buffer: ArrayBuffer): (CityWalkerState | null)[] | null {
        return this.deserializeArrayCore(new MemoryPackReader(buffer));
    }

    static deserializeArrayCore(reader: MemoryPackReader): (CityWalkerState | null)[] | null {
        return reader.readArray(reader => CityWalkerState.deserializeCore(reader));
    }
}
