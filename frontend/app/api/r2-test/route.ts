import { NextResponse } from "next/server";
import { ListObjectsV2Command } from "@aws-sdk/client-s3";
import { r2, R2_BUCKET_NAME } from "@/lib/storage/r2";
import { connection } from "next/server";

export async function GET() {
  await connection();

  try {
    const result = await r2.send(
      new ListObjectsV2Command({
        Bucket: R2_BUCKET_NAME,
        MaxKeys: 5,
      })
    );

    return NextResponse.json({
      message: "Cloudflare R2 connection successful.",
      connected: true,
      bucket: R2_BUCKET_NAME,
      objectCount: result.KeyCount ?? 0,
    });
  } catch (error) {
    console.error("R2 connection failed:", error);

    return NextResponse.json(
      {
        message: "Cloudflare R2 connection failed.",
        connected: false,
      },
      { status: 500 }
    );
  }
}