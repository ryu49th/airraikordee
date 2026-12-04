// DHT11 reader for Jetson Nano header pin 7 (GPIO216 = PBB.00). Run as root.
// Start signal via sysfs (out low 20 ms), then switch to input through the Tegra GPIO
// masked-OE register and busy-poll the IN register via /dev/mem, timing every edge.
// Prints: OK <temp_c> <rh>   or   FAIL <reason>
#define _GNU_SOURCE
#include <fcntl.h>
#include <sched.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <time.h>
#include <unistd.h>

#define GPIO_NUM   216
#define GPIO_BASE  0x6000d000UL
#define PORT       (GPIO_NUM / 8)          // 27 = BB
#define BIT        (GPIO_NUM % 8)          // 0
#define BANK       (PORT / 4)              // 6
#define PIB        (PORT % 4)              // 3
#define REG(off)   (BANK * 0x100 + (off) + PIB * 4)
#define R_IN       REG(0x30)
#define R_MSK_OE   REG(0x90)
#define R_MSK_OUT  REG(0xA0)

static void wr(const char *path, const char *v) {
  int fd = open(path, O_WRONLY);
  if (fd >= 0) { if (write(fd, v, strlen(v)) < 0) {} close(fd); }
}

static long long now_ns(void) {
  struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t);
  return t.tv_sec * 1000000000LL + t.tv_nsec;
}

int main(int argc, char **argv) {
  int tries = argc > 1 ? atoi(argv[1]) : 5;
  int verbose = argc > 2;
  char path[64];
  snprintf(path, sizeof path, "/sys/class/gpio/gpio%d", GPIO_NUM);
  if (access(path, F_OK)) { char n[8]; snprintf(n, sizeof n, "%d", GPIO_NUM); wr("/sys/class/gpio/export", n); usleep(200000); }
  char dirp[96]; snprintf(dirp, sizeof dirp, "%s/direction", path);

  int mfd = open("/dev/mem", O_RDWR | O_SYNC);
  if (mfd < 0) { puts("FAIL need root (/dev/mem)"); return 1; }
  volatile uint8_t *base = mmap(NULL, 0x1000, PROT_READ | PROT_WRITE, MAP_SHARED, mfd, GPIO_BASE);
  if (base == MAP_FAILED) { puts("FAIL mmap"); return 1; }
  volatile uint32_t *in = (volatile uint32_t *)(base + R_IN);
  volatile uint32_t *msk_oe = (volatile uint32_t *)(base + R_MSK_OE);
  volatile uint32_t *msk_out = (volatile uint32_t *)(base + R_MSK_OUT);

  struct sched_param sp = { .sched_priority = 99 };
  sched_setscheduler(0, SCHED_FIFO, &sp);
  mlockall(MCL_CURRENT | MCL_FUTURE);

  wr(dirp, "in"); usleep(10000);
  int idle = (*in >> BIT) & 1;
  if (verbose) printf("idle level %d (should be 1: pull-up)\n", idle);

  for (int attempt = 1; attempt <= tries; attempt++) {
    long long edges[200]; int lv[200]; int ne = 0;
    wr(dirp, "low");                      // start: hold low >= 18 ms
    usleep(20000);
    // The Nano header level shifter holds the last level and the line has no pull-up, so drive it
    // HIGH for ~30 us (end of start signal) before releasing; the shifter then keeps it high.
    *msk_out = (1u << (BIT + 8)) | (1u << BIT);
    { long long h = now_ns(); while (now_ns() - h < 30000) {} }
    *msk_oe = (1u << (BIT + 8)) | 0;      // OE off -> input, line released
    long long t0 = now_ns(), t = t0;
    int last = (*in >> BIT) & 1;
    while ((t = now_ns()) - t0 < 8000000LL && ne < 200) {   // sample 8 ms
      int v = (*in >> BIT) & 1;
      if (v != last) { edges[ne] = t; lv[ne] = v; ne++; last = v; }
    }
    wr(dirp, "in");
    // high pulse widths: rising edge -> next falling edge
    int hw[100], nh = 0;
    for (int i = 0; i + 1 < ne && nh < 100; i++)
      if (lv[i] == 1 && lv[i + 1] == 0) hw[nh++] = (int)((edges[i + 1] - edges[i]) / 1000);
    if (verbose) { printf("try %d: %d edges, %d high pulses:", attempt, ne, nh); for (int i = 0; i < nh; i++) printf(" %d", hw[i]); puts(""); }
    if (nh >= 40) {
      uint8_t b[5] = {0};
      int s = nh - 40;                    // the last 40 high pulses are the data bits
      for (int i = 0; i < 40; i++) b[i / 8] = (b[i / 8] << 1) | (hw[s + i] > 48);
      if ((uint8_t)(b[0] + b[1] + b[2] + b[3]) == b[4] && b[0] <= 100) {
        printf("OK %d.%d %d.%d\n", b[2], b[3], b[0], b[1]);
        return 0;
      }
      if (verbose) printf("  checksum bad: %d %d %d %d %d\n", b[0], b[1], b[2], b[3], b[4]);
    }
    sleep(2);                             // DHT11 needs >= 1 s between reads
  }
  printf("FAIL %s\n", idle ? "no valid frame (check DATA wire / sensor)" : "line held LOW (no pull-up / wrong pin / short)");
  return 2;
}
