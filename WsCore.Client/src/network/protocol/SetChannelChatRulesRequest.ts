import { MemoryPackWriter } from "./MemoryPackWriter.js";
import { MemoryPackReader } from "./MemoryPackReader.js";

export class SetChannelChatRulesRequest {
    roomId: string | null;
    slowModeSeconds: number;
    profanityFilter: boolean;

    constructor() {
        this.roomId = null;
        this.slowModeSeconds = 0;
        this.profanityFilter = false;

    }

    static serialize(value: SetChannelChatRulesRequest | null): Uint8Array {
        const writer = MemoryPackWriter.getSharedInstance();
        this.serializeCore(writer, value);
        return writer.toArray();
    }

    static serializeCore(writer: MemoryPackWriter, value: SetChannelChatRulesRequest | null): void {
        if (value == null) {
            writer.writeNullObjectHeader();
            return;
        }

        writer.writeObjectHeader(3);
        writer.writeString(value.roomId);
        writer.writeInt32(value.slowModeSeconds);
        writer.writeBoolean(value.profanityFilter);

    }

    static serializeArray(value: (SetChannelChatRulesRequest | null)[] | null): Uint8Array {
        const writer = MemoryPackWriter.getSharedInstance();
        this.serializeArrayCore(writer, value);
        return writer.toArray();
    }

    static serializeArrayCore(writer: MemoryPackWriter, value: (SetChannelChatRulesRequest | null)[] | null): void {
        writer.writeArray(value, (writer, x) => SetChannelChatRulesRequest.serializeCore(writer, x));
    }

    static deserialize(buffer: ArrayBuffer): SetChannelChatRulesRequest | null {
        return this.deserializeCore(new MemoryPackReader(buffer));
    }

    static deserializeCore(reader: MemoryPackReader): SetChannelChatRulesRequest | null {
        const [ok, count] = reader.tryReadObjectHeader();
        if (!ok) {
            return null;
        }

        const value = new SetChannelChatRulesRequest();
        if (count == 3) {
            value.roomId = reader.readString();
            value.slowModeSeconds = reader.readInt32();
            value.profanityFilter = reader.readBoolean();

        }
        else if (count > 3) {
            throw new Error("Current object's property count is larger than type schema, can't deserialize about versioning.");
        }
        else {
            if (count == 0) return value;
            value.roomId = reader.readString(); if (count == 1) return value;
            value.slowModeSeconds = reader.readInt32(); if (count == 2) return value;
            value.profanityFilter = reader.readBoolean(); if (count == 3) return value;

        }
        return value;
    }

    static deserializeArray(buffer: ArrayBuffer): (SetChannelChatRulesRequest | null)[] | null {
        return this.deserializeArrayCore(new MemoryPackReader(buffer));
    }

    static deserializeArrayCore(reader: MemoryPackReader): (SetChannelChatRulesRequest | null)[] | null {
        return reader.readArray(reader => SetChannelChatRulesRequest.deserializeCore(reader));
    }
}
