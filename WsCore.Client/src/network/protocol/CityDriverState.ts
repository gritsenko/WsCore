import { MemoryPackWriter } from "./MemoryPackWriter.js";
import { MemoryPackReader } from "./MemoryPackReader.js";

export class CityDriverState {
    clientId: number;
    name: string | null;
    x: number;
    z: number;
    heading: number;
    speed: number;
    color: number;
    model: number;
    damage: number;
    cargo: number;

    constructor() {
        this.clientId = 0;
        this.name = null;
        this.x = 0;
        this.z = 0;
        this.heading = 0;
        this.speed = 0;
        this.color = 0;
        this.model = 0;
        this.damage = 0;
        this.cargo = 0;

    }

    static serialize(value: CityDriverState | null): Uint8Array {
        const writer = MemoryPackWriter.getSharedInstance();
        this.serializeCore(writer, value);
        return writer.toArray();
    }

    static serializeCore(writer: MemoryPackWriter, value: CityDriverState | null): void {
        if (value == null) {
            writer.writeNullObjectHeader();
            return;
        }

        writer.writeObjectHeader(10);
        writer.writeUint32(value.clientId);
        writer.writeString(value.name);
        writer.writeFloat32(value.x);
        writer.writeFloat32(value.z);
        writer.writeFloat32(value.heading);
        writer.writeFloat32(value.speed);
        writer.writeUint8(value.color);
        writer.writeUint8(value.model);
        writer.writeUint8(value.damage);
        writer.writeUint8(value.cargo);

    }

    static serializeArray(value: (CityDriverState | null)[] | null): Uint8Array {
        const writer = MemoryPackWriter.getSharedInstance();
        this.serializeArrayCore(writer, value);
        return writer.toArray();
    }

    static serializeArrayCore(writer: MemoryPackWriter, value: (CityDriverState | null)[] | null): void {
        writer.writeArray(value, (writer, x) => CityDriverState.serializeCore(writer, x));
    }

    static deserialize(buffer: ArrayBuffer): CityDriverState | null {
        return this.deserializeCore(new MemoryPackReader(buffer));
    }

    static deserializeCore(reader: MemoryPackReader): CityDriverState | null {
        const [ok, count] = reader.tryReadObjectHeader();
        if (!ok) {
            return null;
        }

        const value = new CityDriverState();
        if (count == 10) {
            value.clientId = reader.readUint32();
            value.name = reader.readString();
            value.x = reader.readFloat32();
            value.z = reader.readFloat32();
            value.heading = reader.readFloat32();
            value.speed = reader.readFloat32();
            value.color = reader.readUint8();
            value.model = reader.readUint8();
            value.damage = reader.readUint8();
            value.cargo = reader.readUint8();

        }
        else if (count > 10) {
            throw new Error("Current object's property count is larger than type schema, can't deserialize about versioning.");
        }
        else {
            if (count == 0) return value;
            value.clientId = reader.readUint32(); if (count == 1) return value;
            value.name = reader.readString(); if (count == 2) return value;
            value.x = reader.readFloat32(); if (count == 3) return value;
            value.z = reader.readFloat32(); if (count == 4) return value;
            value.heading = reader.readFloat32(); if (count == 5) return value;
            value.speed = reader.readFloat32(); if (count == 6) return value;
            value.color = reader.readUint8(); if (count == 7) return value;
            value.model = reader.readUint8(); if (count == 8) return value;
            value.damage = reader.readUint8(); if (count == 9) return value;
            value.cargo = reader.readUint8(); if (count == 10) return value;

        }
        return value;
    }

    static deserializeArray(buffer: ArrayBuffer): (CityDriverState | null)[] | null {
        return this.deserializeArrayCore(new MemoryPackReader(buffer));
    }

    static deserializeArrayCore(reader: MemoryPackReader): (CityDriverState | null)[] | null {
        return reader.readArray(reader => CityDriverState.deserializeCore(reader));
    }
}
