-- Fuller customer details: title, a separate landline, and the house number.
-- "phone" stays the mobile number and "address" the street name.

-- AlterTable
ALTER TABLE "public"."customers" ADD COLUMN     "title" TEXT,
ADD COLUMN     "landline" TEXT,
ADD COLUMN     "houseNumber" TEXT;
