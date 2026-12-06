import { MemoryPackWriter } from "./MemoryPackWriter.js";
import { MemoryPackReader } from "./MemoryPackReader.js";

export class CityNoticeEvent {
    gameId: string | null;
    kind: number;
    amount: number;
    arg: number;

    constructor() {
        this.gameId = null;
        this.kind = 0;
        this.amount = 0;
        this.arg = 0;

    }

    static serialize(value: CityNoticeEvent | null): Uint8Array {
        const writer = MemoryPackWriter.getSharedInstance();
        this.serializeCore(writer, value);
        return writer.toArray();
    }

    static serializeCore(writer: MemoryPackWriter, value: CityNoticeEvent | null): void {
        if (value == null) {
            writer.writeNullObjectHeader();
            return;
        }

        writer.writeObjectHeader(4);
        writer.writeString(value.gameId);
        writer.writeUint8(value.kind);
        writer.writeInt32(value.amount);
        writer.writeUint8(value.arg);

    }

    static serializeArray(value: (CityNoticeEvent | null)[] | null): Uint8Array {
        const writer = MemoryPackWriter.getSharedInstance();
        this.serializeArrayCore(writer, value);
        return writer.toArray();
    }

    static serializeArrayCore(writer: MemoryPackWriter, value: (CityNoticeEvent | null)[] | null): void {
        writer.writeArray(value, (writer, x) => CityNoticeEvent.serializeCore(writer, x));
    }

    static deserialize(buffer: ArrayBuffer): CityNoticeEvent | null {
        return this.deserializeCore(new MemoryPackReader(buffer));
    }

    static deserializeCore(reader: MemoryPackReader): CityNoticeEvent | null {
        const [ok, count] = reader.tryReadObjectHeader();
        if (!ok) {
            return null;
        }

        const value = new CityNoticeEvent();
        if (count == 4) {
            value.gameId = reader.readString();
            value.kind = reader.readUint8();
            value.amount = reader.readInt32();
            value.arg = reader.readUint8();

        }
        else if (count > 4) {
            throw new Error("Current object's property count is larger than type schema, can't deserialize about versioning.");
        }
        else {
            if (count == 0) return value;
            value.gameId = reader.readString(); if (count == 1) return value;
            value.kind = reader.readUint8(); if (count == 2) return value;
            value.amount = reader.readInt32(); if (count == 3) return value;
            value.arg = reader.readUint8(); if (count == 4) return value;

        }
        return value;
    }

    static deserializeArray(buffer: ArrayBuffer): (CityNoticeEvent | null)[] | null {
        return this.deserializeArrayCore(new MemoryPackReader(buffer));
    }

    static deserializeArrayCore(reader: MemoryPackReader): (CityNoticeEvent | null)[] | null {
        return reader.readArray(reader => CityNoticeEvent.deserializeCore(reader));
    }
}
