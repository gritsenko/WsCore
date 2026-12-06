import { MemoryPackWriter } from "./MemoryPackWriter.js";
import { MemoryPackReader } from "./MemoryPackReader.js";

export class CityOrderSpot {
    id: number;
    kind: number;
    x: number;
    z: number;
    reward: number;

    constructor() {
        this.id = 0;
        this.kind = 0;
        this.x = 0;
        this.z = 0;
        this.reward = 0;

    }

    static serialize(value: CityOrderSpot | null): Uint8Array {
        const writer = MemoryPackWriter.getSharedInstance();
        this.serializeCore(writer, value);
        return writer.toArray();
    }

    static serializeCore(writer: MemoryPackWriter, value: CityOrderSpot | null): void {
        if (value == null) {
            writer.writeNullObjectHeader();
            return;
        }

        writer.writeObjectHeader(5);
        writer.writeUint32(value.id);
        writer.writeUint8(value.kind);
        writer.writeFloat32(value.x);
        writer.writeFloat32(value.z);
        writer.writeInt32(value.reward);

    }

    static serializeArray(value: (CityOrderSpot | null)[] | null): Uint8Array {
        const writer = MemoryPackWriter.getSharedInstance();
        this.serializeArrayCore(writer, value);
        return writer.toArray();
    }

    static serializeArrayCore(writer: MemoryPackWriter, value: (CityOrderSpot | null)[] | null): void {
        writer.writeArray(value, (writer, x) => CityOrderSpot.serializeCore(writer, x));
    }

    static deserialize(buffer: ArrayBuffer): CityOrderSpot | null {
        return this.deserializeCore(new MemoryPackReader(buffer));
    }

    static deserializeCore(reader: MemoryPackReader): CityOrderSpot | null {
        const [ok, count] = reader.tryReadObjectHeader();
        if (!ok) {
            return null;
        }

        const value = new CityOrderSpot();
        if (count == 5) {
            value.id = reader.readUint32();
            value.kind = reader.readUint8();
            value.x = reader.readFloat32();
            value.z = reader.readFloat32();
            value.reward = reader.readInt32();

        }
        else if (count > 5) {
            throw new Error("Current object's property count is larger than type schema, can't deserialize about versioning.");
        }
        else {
            if (count == 0) return value;
            value.id = reader.readUint32(); if (count == 1) return value;
            value.kind = reader.readUint8(); if (count == 2) return value;
            value.x = reader.readFloat32(); if (count == 3) return value;
            value.z = reader.readFloat32(); if (count == 4) return value;
            value.reward = reader.readInt32(); if (count == 5) return value;

        }
        return value;
    }

    static deserializeArray(buffer: ArrayBuffer): (CityOrderSpot | null)[] | null {
        return this.deserializeArrayCore(new MemoryPackReader(buffer));
    }

    static deserializeArrayCore(reader: MemoryPackReader): (CityOrderSpot | null)[] | null {
        return reader.readArray(reader => CityOrderSpot.deserializeCore(reader));
    }
}
