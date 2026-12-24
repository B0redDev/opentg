/* What Blood cannot say itself on macOS. An entry in the login keychain belongs to the program that wrote it: macOS asks
   the user before any other reads it. */
#include <Security/Security.h>
#include <stdint.h>
#include <string.h>

static CFMutableDictionaryRef entry(const uint8_t *account, size_t length) {
  CFMutableDictionaryRef d = CFDictionaryCreateMutable(NULL, 0, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
  CFStringRef name = CFStringCreateWithBytes(NULL, account, (CFIndex)length, kCFStringEncodingUTF8, false);
  CFDictionarySetValue(d, kSecClass, kSecClassGenericPassword);
  CFDictionarySetValue(d, kSecAttrService, CFSTR("opentg"));
  CFDictionarySetValue(d, kSecAttrAccount, name);
  CFRelease(name);
  return d;
}

/* The status of Security.framework: 0 is success. */
int32_t opentg_keychain_get(const uint8_t *account, size_t length, uint8_t *out, size_t room, uint64_t *size) {
  *size = 0;
  CFMutableDictionaryRef query = entry(account, length);
  CFDictionarySetValue(query, kSecReturnData, kCFBooleanTrue);
  CFTypeRef found = NULL;
  OSStatus status = SecItemCopyMatching(query, &found);
  CFRelease(query);
  if (status == errSecSuccess) {
    size_t n = (size_t)CFDataGetLength(found);
    if (n > room) status = errSecBufferTooSmall;
    else {
      memcpy(out, CFDataGetBytePtr(found), n);
      *size = n;
    }
  }
  if (found) CFRelease(found);
  return status;
}

int32_t opentg_keychain_set(const uint8_t *account, size_t length, const uint8_t *secret, size_t size) {
  CFMutableDictionaryRef query = entry(account, length);
  CFMutableDictionaryRef change = CFDictionaryCreateMutable(NULL, 0, &kCFTypeDictionaryKeyCallBacks, &kCFTypeDictionaryValueCallBacks);
  CFDataRef data = CFDataCreate(NULL, secret, (CFIndex)size);
  CFDictionarySetValue(change, kSecValueData, data);
  OSStatus status = SecItemUpdate(query, change);
  if (status == errSecItemNotFound) {
    CFDictionarySetValue(query, kSecValueData, data);
    status = SecItemAdd(query, NULL);
  }
  CFRelease(data);
  CFRelease(change);
  CFRelease(query);
  return status;
}

/* What a status means, in words. */
void opentg_keychain_why(int32_t status, uint8_t *out, size_t room, uint64_t *size) {
  *size = 0;
  CFStringRef text = SecCopyErrorMessageString(status, NULL);
  if (!text) return;
  CFIndex used = 0;
  CFStringGetBytes(text, CFRangeMake(0, CFStringGetLength(text)), kCFStringEncodingUTF8, '?', false, out, (CFIndex)room, &used);
  *size = (uint64_t)used;
  CFRelease(text);
}

#if defined(__x86_64__)
/* Blood 0.0.21 calls these by their first names, which on Intel Macs still fill the structures of before macOS 10.6. */
#include <sys/stat.h>
int old_stat(const char *path, struct stat *st) __asm("_stat");
int old_stat(const char *path, struct stat *st) { return stat(path, st); }
int old_lstat(const char *path, struct stat *st) __asm("_lstat");
int old_lstat(const char *path, struct stat *st) { return lstat(path, st); }
int old_fstat(int fd, struct stat *st) __asm("_fstat");
int old_fstat(int fd, struct stat *st) { return fstat(fd, st); }
int old_fstatat(int fd, const char *path, struct stat *st, int flags) __asm("_fstatat");
int old_fstatat(int fd, const char *path, struct stat *st, int flags) { return fstatat(fd, path, st, flags); }
#endif
