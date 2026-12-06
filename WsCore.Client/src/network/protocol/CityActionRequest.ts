import { MemoryPackWriter } from "./MemoryPackWriter.js";
import { MemoryPackReader } from "./MemoryPackReader.js";

export class CityActionRequest {
    gameId: string | null;
    action: number;
    arg: number;

    constructor() {
        this.gameId = null;
        this.action = 0;
        this.arg = 0;

    }

    static serialize(value: CityActionRequest | null): Uint8Array {
        const writer = MemoryPackWriter.getSharedInstance();
        this.serializeCore(writer, value);
        return writer.toArray();
    }

    static serializeCore(writer: MemoryPackWriter, value: CityActionRequest | null): void {
        if (value == null) {
            writer.writeNullObjectHeader();
            return;
        }

        writer.writeObjectHeader(3);
        writer.writeString(value.gameId);
        writer.writeUint8(value.action);
        writer.writeUint8(value.arg);

    }

    static serializeArray(value: (CityActionRequest | null)[] | null): Uint8Array {
        const writer = MemoryPackWriter.getSharedInstance();
        this.serializeArrayCore(writer, value);
        return writer.toArray();
    }

    static serializeArrayCore(writer: MemoryPackWriter, value: (CityActionRequest | null)[] | null): void {
        writer.writeArray(value, (writer, x) => CityActionRequest.serializeCore(writer, x));
    }

    static deserialize(buffer: ArrayBuffer): CityActionRequest | null {
        return this.deserializeCore(new MemoryPackReader(buffer));
    }

    static deserializeCore(reader: MemoryPackReader): CityActionRequest | null {
        const [ok, count] = reader.tryReadObjectHeader();
        if (!ok) {
            return null;
        }

        const value = new CityActionRequest();
        if (count == 3) {
            value.gameId = reader.readString();
            value.action = reader.readUint8();
            value.arg = reader.readUint8();

        }
        else if (count > 3) {
            throw new Error("Current object's property count is larger than type schema, can't deserialize about versioning.");
        }
        else {
            if (count == 0) return value;
            value.gameId = reader.readString(); if (count == 1) return value;
            value.action = reader.readUint8(); if (count == 2) return value;
            value.arg = reader.readUint8(); if (count == 3) return value;

        }
        return value;
    }

    static deserializeArray(buffer: ArrayBuffer): (CityActionRequest | null)[] | null {
        return this.deserializeArrayCore(new MemoryPackReader(buffer));
    }

    static deserializeArrayCore(reader: MemoryPackReader): (CityActionRequest | null)[] | null {
        return reader.readArray(reader => CityActionRequest.deserializeCore(reader));
    }
}
